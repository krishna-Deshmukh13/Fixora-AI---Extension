import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { AIManager } from './aiManager';
import { PrivacyManager } from '../security/privacyManager';
import { FileUtils } from '../utils/fileUtils';
import { ProcessManager } from '../utils/processManager';
import { ChatContextAttachment } from '../types/webview';
import { BRANDING } from '../constants/branding';
import { Logger } from '../utils/logger';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  contextAttached?: {
    activeFile?: string;
    selectionRange?: string;
    diagnosticsCount?: number;
    referencedFiles?: string[];
  };
}

/**
 * Context-aware AI chat orchestrator with explicit attach/remove controls,
 * bounded context windows, exclusion enforcement, and client-side secret redaction.
 */
export class ChatManager {
  private static instance: ChatManager;
  private logger = Logger.getInstance();
  private messages: ChatMessage[] = [];
  private manualAttachedFiles = new Set<string>();
  private enabledKinds = new Set<'git-diff' | 'diagnostic' | 'symbols'>(['diagnostic']);
  private suppressedAttachmentIds = new Set<string>();

  private static readonly MAX_HISTORY_TURNS = 10;
  private static readonly MAX_CONTEXT_CHARS = 14000;

  private constructor(private readonly aiManager: AIManager) {}

  public static initialize(aiManager: AIManager): ChatManager {
    if (!ChatManager.instance) {
      ChatManager.instance = new ChatManager(aiManager);
    }
    return ChatManager.instance;
  }

  public static getInstance(): ChatManager {
    if (!ChatManager.instance) {
      throw new Error('ChatManager must be initialized before use.');
    }
    return ChatManager.instance;
  }

  public getMessages(): ChatMessage[] {
    return [...this.messages];
  }

  public clearMessages(): void {
    this.messages = [];
  }

  /**
   * Attaches a workspace file explicitly if allowed by exclusion and privacy policies.
   */
  public attachFile(filePath: string): boolean {
    if (!filePath || FileUtils.isFileExcluded(filePath) || !PrivacyManager.getInstance().isFileSafeForTransmission(filePath)) {
      vscode.window.showWarningMessage(
        `${BRANDING.PRODUCT_NAME}: "${path.basename(filePath || 'file')}" is excluded or contains sensitive credentials and cannot be attached.`
      );
      return false;
    }
    this.manualAttachedFiles.add(filePath);
    this.suppressedAttachmentIds.delete(`file:${filePath}`);
    return true;
  }

  public async toggleContextAttachment(kind: 'git-diff' | 'diagnostic' | 'symbols'): Promise<void> {
    if (this.enabledKinds.has(kind)) {
      this.enabledKinds.delete(kind);
    } else {
      this.enabledKinds.add(kind);
      this.suppressedAttachmentIds.delete(`kind:${kind}`);
    }
  }

  public removeContextAttachment(contextId: string): void {
    if (contextId.startsWith('file:')) {
      this.manualAttachedFiles.delete(contextId.slice(5));
    } else if (contextId.startsWith('kind:')) {
      const k = contextId.slice(5) as 'git-diff' | 'diagnostic' | 'symbols';
      this.enabledKinds.delete(k);
    }
    this.suppressedAttachmentIds.add(contextId);
  }

  public clearSuppressedForNewEditor(): void {
    this.suppressedAttachmentIds.delete('active-file');
    this.suppressedAttachmentIds.delete('selection');
  }

  /**
   * Returns visible context pills representing exactly what source context will be attached.
   */
  public getContextAttachments(): ChatContextAttachment[] {
    const attachments: ChatContextAttachment[] = [];
    const editor = vscode.window.activeTextEditor;

    if (editor && editor.document) {
      const doc = editor.document;
      const filePath = doc.fileName || doc.uri?.fsPath || '';
      const safe = !FileUtils.isFileExcluded(filePath) && PrivacyManager.getInstance().isFileSafeForTransmission(filePath);

      if (safe) {
        if (editor.selection && !editor.selection.isEmpty && !this.suppressedAttachmentIds.has('selection')) {
          attachments.push({
            id: 'selection',
            kind: 'selection',
            label: `Selection (Ln ${editor.selection.start.line + 1}-${editor.selection.end.line + 1})`,
            filePath,
            removable: true,
          });
        } else if (!this.suppressedAttachmentIds.has('active-file')) {
          attachments.push({
            id: 'active-file',
            kind: 'active-file',
            label: `File: ${path.basename(filePath)}`,
            filePath,
            removable: true,
          });
        }
      }

      if (this.enabledKinds.has('diagnostic') && !this.suppressedAttachmentIds.has('kind:diagnostic')) {
        const diags = vscode.languages.getDiagnostics(doc.uri) || [];
        if (diags.length > 0) {
          attachments.push({
            id: 'kind:diagnostic',
            kind: 'diagnostic',
            label: `Problems (${diags.length})`,
            removable: true,
          });
        }
      }
    }

    if (this.enabledKinds.has('git-diff') && !this.suppressedAttachmentIds.has('kind:git-diff')) {
      attachments.push({
        id: 'kind:git-diff',
        kind: 'git-diff',
        label: 'Git Diff',
        removable: true,
      });
    }

    if (this.enabledKinds.has('symbols') && !this.suppressedAttachmentIds.has('kind:symbols')) {
      attachments.push({
        id: 'kind:symbols',
        kind: 'symbols',
        label: 'File Symbols',
        removable: true,
      });
    }

    for (const filePath of this.manualAttachedFiles) {
      attachments.push({
        id: `file:${filePath}`,
        kind: 'attached-file',
        label: `@${path.basename(filePath)}`,
        filePath,
        removable: true,
      });
    }

    return attachments;
  }

  /**
   * Resolves bounded editor context: active file snippet, selection, diagnostics, symbols, git diff, and @file mentions.
   */
  public async resolveContext(userPrompt: string): Promise<{
    contextHeader: string;
    referencedFiles: string[];
    activeFile?: string;
    diagnosticsCount: number;
    selectionRange?: string;
  }> {
    const privacy = PrivacyManager.getInstance();
    const referencedFiles: string[] = [];
    const contextSections: string[] = [];
    let activeFile: string | undefined;
    let selectionRange: string | undefined;
    let diagnosticsCount = 0;

    // 1. Check active editor context (respecting exclusions, .env protection & user removal)
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document) {
      const candidatePath = editor.document.fileName || editor.document.uri?.fsPath || '';
      const isAllowed =
        !FileUtils.isFileExcluded(candidatePath) &&
        privacy.isFileSafeForTransmission(candidatePath);

      if (isAllowed) {
        activeFile = candidatePath;
        const selection = editor.selection;

        if (selection && !selection.isEmpty && !this.suppressedAttachmentIds.has('selection')) {
          const selectedCode = editor.document.getText(selection);
          selectionRange = `Lines ${selection.start.line + 1}-${selection.end.line + 1}`;
          contextSections.push(
            `[Active Selection in ${path.basename(activeFile)} (${selectionRange})]:\n\`\`\`${editor.document.languageId}\n${selectedCode}\n\`\`\``
          );
        } else if (!this.suppressedAttachmentIds.has('active-file')) {
          const line = selection ? selection.active.line : 0;
          const startLine = Math.max(0, line - 25);
          const endLine = Math.min(Math.max(0, editor.document.lineCount - 1), line + 25);
          const endLen = typeof editor.document.lineAt === 'function' ? editor.document.lineAt(endLine).text.length : 100;
          const snippetRange = new vscode.Range(startLine, 0, endLine, endLen);
          const snippet = editor.document.getText(snippetRange);
          contextSections.push(
            `[Active File Context: ${path.basename(activeFile)} (Lines ${startLine + 1}-${endLine + 1} of ${editor.document.lineCount})]:\n\`\`\`${editor.document.languageId}\n${snippet}\n\`\`\``
          );
        }

        // Symbols extraction when enabled
        if (this.enabledKinds.has('symbols')) {
          const symbols = this.extractRelevantSymbols(editor.document.getText());
          if (symbols.length > 0) {
            contextSections.push(`[Relevant Symbols in ${path.basename(activeFile)}]:\n${symbols.join(', ')}`);
          }
        }
      }

      // Active diagnostics on current file
      if (this.enabledKinds.has('diagnostic') && !this.suppressedAttachmentIds.has('kind:diagnostic')) {
        const docDiags = vscode.languages.getDiagnostics(editor.document.uri) || [];
        if (docDiags.length > 0) {
          diagnosticsCount = docDiags.length;
          const diagsSummary = docDiags
            .slice(0, 6)
            .map((d) => `• Line ${d.range.start.line + 1}: [${d.severity}] ${d.message}`)
            .join('\n');
          contextSections.push(`[Active File Diagnostics (${docDiags.length} issues)]:\n${diagsSummary}`);
        }
      }
    }

    // 2. Git diff context if enabled
    if (this.enabledKinds.has('git-diff') && !this.suppressedAttachmentIds.has('kind:git-diff')) {
      try {
        const diffRes = await ProcessManager.execute('git', ['diff', '--unified=3'], { timeoutMs: 5000 });
        if (diffRes.exitCode === 0 && diffRes.stdout && diffRes.stdout.trim()) {
          const boundedDiff = diffRes.stdout.split(/\r?\n/).slice(0, 120).join('\n');
          contextSections.push(`[Workspace Git Diff]:\n\`\`\`diff\n${boundedDiff}\n\`\`\``);
        }
      } catch {
        // Git unavailable
      }
    }

    // 3. Manually attached files + @file mentions (bounded & privacy-checked)
    const filesToAttach = new Set<string>(this.manualAttachedFiles);
    const mentionRegex = /@([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)/g;
    let match: RegExpExecArray | null;
    while ((match = mentionRegex.exec(userPrompt)) !== null) {
      filesToAttach.add(match[1]);
    }

    const workspaceFolders = vscode.workspace.workspaceFolders;
    const root = workspaceFolders && workspaceFolders.length > 0 ? workspaceFolders[0].uri.fsPath : '';

    for (const relOrAbs of filesToAttach) {
      const absPath = path.isAbsolute(relOrAbs) || !root ? relOrAbs : path.join(root, relOrAbs);
      if (
        FileUtils.isFileExcluded(absPath) ||
        !privacy.isFileSafeForTransmission(absPath) ||
        !fs.existsSync(absPath)
      ) {
        continue;
      }
      try {
        const content = fs.readFileSync(absPath, 'utf8');
        const lines = content.split(/\r?\n/).slice(0, 100).join('\n');
        referencedFiles.push(path.basename(absPath));
        contextSections.push(`[Attached File ${path.basename(absPath)}]:\n\`\`\`\n${lines}\n\`\`\``);
      } catch {
        // Skip unreadable files
      }
    }

    // Enforce client-side secret redaction and bounded context ceiling across ALL context
    let combinedContext = privacy.redactSecrets(contextSections.join('\n\n'));
    if (combinedContext.length > ChatManager.MAX_CONTEXT_CHARS) {
      combinedContext = combinedContext.slice(0, ChatManager.MAX_CONTEXT_CHARS) + '\n...[Context truncated to bounded limit]';
    }

    return {
      contextHeader: combinedContext,
      referencedFiles,
      activeFile,
      diagnosticsCount,
      selectionRange,
    };
  }

  /**
   * Sends user message, attaches active bounded context, scrubs secrets, and streams response chunks.
   */
  public async sendMessage(
    userPrompt: string,
    onChunk: (chunk: string) => void,
    cancellationToken?: vscode.CancellationToken
  ): Promise<string> {
    if (!userPrompt.trim()) {
      return '';
    }

    const privacy = PrivacyManager.getInstance();
    const redactedPrompt = privacy.redactSecrets(userPrompt);
    const context = await this.resolveContext(userPrompt);

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: redactedPrompt,
      timestamp: new Date().toISOString(),
      contextAttached: {
        activeFile: context.activeFile,
        selectionRange: context.selectionRange,
        diagnosticsCount: context.diagnosticsCount,
        referencedFiles: context.referencedFiles,
      },
    };

    this.messages.push(userMessage);

    let promptToSend = '';
    if (context.contextHeader) {
      promptToSend += `--- RELEVANT CONTEXT ---\n${context.contextHeader}\n\n`;
    }

    const recentTurns = this.messages.slice(-ChatManager.MAX_HISTORY_TURNS);
    if (recentTurns.length > 1) {
      promptToSend += '--- CONVERSATION HISTORY ---\n';
      for (const msg of recentTurns.slice(0, -1)) {
        promptToSend += `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}\n`;
      }
      promptToSend += '\n';
    }

    promptToSend += `User: ${redactedPrompt}\nAssistant:`;

    const uiMode = vscode.workspace
      .getConfiguration(BRANDING.CONFIG_SECTION)
      .get<string>('uiMode', 'beginner');
    const styleNote =
      uiMode === 'beginner'
        ? 'Explain concepts in clear, plain English suitable for beginners while keeping code fixes accurate.'
        : 'Be concise, technical, and code-centric with idiomatic recommendations.';

    const systemInstruction = `You are ${BRANDING.PRODUCT_NAME}, an expert software engineering assistant integrated directly into VS Code.
Help the developer understand code, find and fix bugs, improve safety, and write tests.
${styleNote}`;

    try {
      const response = await this.aiManager.streamChat(
        promptToSend,
        onChunk,
        systemInstruction,
        cancellationToken
      );

      const assistantMessage: ChatMessage = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString(),
      };

      this.messages.push(assistantMessage);

      if (this.messages.length > ChatManager.MAX_HISTORY_TURNS * 2) {
        this.messages = this.messages.slice(-ChatManager.MAX_HISTORY_TURNS * 2);
      }

      return response;
    } catch (err: any) {
      this.logger.error('Chat failed in ChatManager', err);
      throw err;
    }
  }

  private extractRelevantSymbols(code: string): string[] {
    const found = new Set<string>();
    const symRegex = /(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|def)\s+([a-zA-Z_][a-zA-Z0-9_]*)/g;
    let m: RegExpExecArray | null;
    while ((m = symRegex.exec(code)) !== null && found.size < 25) {
      found.add(m[1]);
    }
    return Array.from(found);
  }
}
