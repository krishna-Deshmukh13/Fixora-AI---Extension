import * as vscode from 'vscode';
import {
  ChatMessage,
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from '../types/webview';
import { ReviewResult } from '../types/review';
import { ErrorExplanationResult } from '../types/providers';
import { Logger } from '../utils/logger';
import { getNonce } from '../utils/nonce';
import { HistoryManager } from '../history/historyManager';
import { FixEngine } from '../fixes/fixEngine';
import { ErrorLensManager } from '../diagnostics/errorLensManager';
import { ComplexityLensManager } from '../metrics/complexityLensManager';
import { PrettierFormatter } from '../formatter/prettierFormatter';
import { RealtimeLinter } from '../linter/realtimeLinter';
import { AIManager } from '../ai/aiManager';
import { BRANDING } from '../constants/branding';
import { ChatManager } from '../ai/chatManager';
import { LanguageDetector } from '../utils/languageDetector';
import { FixVerificationResult } from '../types/review';
import { ChatContextAttachment, RevionUiMode } from '../types/webview';

export { getNonce };

export interface SidebarStats {
  totalReviews: number;
  totalIssuesDetected: number;
  criticalCount: number;
  warningCount: number;
  fixesAccepted: number;
}

/**
 * Manages the Revion Sidebar Webview in the Activity Bar.
 */
export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = BRANDING.VIEW_ID_SIDEBAR;

  private _view?: vscode.WebviewView;
  private _logger = Logger.getInstance();
  private _stats: SidebarStats = {
    totalReviews: 0,
    totalIssuesDetected: 0,
    criticalCount: 0,
    warningCount: 0,
    fixesAccepted: 0,
  };
  private _currentReview: ReviewResult | null = null;
  private _activeExplanation: {
    error: string;
    explanation: ErrorExplanationResult;
    filePath?: string;
    line?: number;
  } | null = null;
  private _recentFiles: string[] = [];
  private _chatMessages: ChatMessage[] = [];
  private _lastVerification: FixVerificationResult | null = null;
  private _ignoredFindingIds = new Set<string>();
  private _analysisStatus: string = 'Ready';
  private _connectionStatus: { ok: boolean; message: string } | null = null;
  private _chatCts: vscode.CancellationTokenSource | null = null;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _context: vscode.ExtensionContext
  ) {
    this.loadPersistedStats();
    this.registerActiveEditorListener();
  }

  private registerActiveEditorListener(): void {
    vscode.window.onDidChangeActiveTextEditor(() => {
      this.broadcastState();
    }, null, this._context.subscriptions);

    vscode.window.onDidChangeTextEditorSelection(() => {
      this.broadcastState();
    }, null, this._context.subscriptions);
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    const isConfigured = this.isApiKeyConfigured();
    const config = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
    const rawModel = config.get<string>('model', BRANDING.DEFAULT_GEMINI_MODEL);
    const retiredModels = new Set(['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro']);
    const activeModel = retiredModels.has(rawModel) ? BRANDING.DEFAULT_GEMINI_MODEL : rawModel;
    const learningMode = config.get<boolean>('enableLearningMode', false);

    webviewView.webview.html = this.getHtmlForWebview(
      webviewView.webview,
      isConfigured,
      activeModel,
      learningMode
    );

    // Handle messages coming from Webview UI
    webviewView.webview.onDidReceiveMessage(
      async (message: WebviewToExtensionMessage) => {
        await this.handleWebviewMessage(message);
      },
      undefined,
      this._context.subscriptions
    );

    // Initial state broadcast
    this.broadcastState();
  }

  /**
   * Handle user action messages received from the webview.
   */
  public async handleWebviewMessage(message: WebviewToExtensionMessage): Promise<void> {
    this._logger.info(`Revion sidebar received action: ${message.type}`);

    switch (message.type) {
      case 'requestInitialState':
        this.broadcastState();
        break;

      case 'analyzeCode':
        await vscode.commands.executeCommand('fixora.analyzeCode', {
          scope: message.scope || 'file',
          includeAi: Boolean(message.includeAi),
        });
        break;

      case 'setUiMode': {
        const cfgMode = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
        await cfgMode.update('uiMode', message.mode, vscode.ConfigurationTarget.Global);
        this.broadcastState();
        break;
      }

      case 'runReviewSelection':
        await vscode.commands.executeCommand('fixora.reviewSelection');
        break;

      case 'runReviewFile':
        await vscode.commands.executeCommand('fixora.reviewFile');
        break;

      case 'runReviewWorkspace':
        await vscode.commands.executeCommand('fixora.reviewWorkspace');
        break;

      case 'runSecurityScan':
        await vscode.commands.executeCommand('fixora.securityScan');
        break;

      case 'runPerformanceReview':
        await vscode.commands.executeCommand('fixora.performanceReview');
        break;

      case 'runComplexityAudit':
        await vscode.commands.executeCommand('fixora.qualityReview');
        break;

      case 'generateTests':
        await vscode.commands.executeCommand('fixora.generateTests');
        break;

      case 'reviewPullRequest':
        await vscode.commands.executeCommand('fixora.reviewPullRequest');
        break;

      case 'auditDependencies':
        await vscode.commands.executeCommand('fixora.auditDependencies');
        break;

      case 'workspaceHealth':
        await vscode.commands.executeCommand('fixora.workspaceHealth');
        break;

      case 'explainTerminalError':
        await vscode.commands.executeCommand('fixora.explainTerminal');
        break;

      case 'exportReport':
        await vscode.commands.executeCommand('fixora.exportReport');
        break;

      case 'installGitHook':
        await vscode.commands.executeCommand('fixora.installGitHook');
        break;

      case 'formatDocument':
        await vscode.commands.executeCommand('fixora.formatDocument');
        break;

      case 'toggleErrorLens':
        await vscode.commands.executeCommand('fixora.toggleInlineDiagnostics');
        this.broadcastState();
        break;

      case 'toggleComplexityLens':
        await vscode.commands.executeCommand('fixora.toggleComplexityLens');
        this.broadcastState();
        break;

      case 'toggleFormatter':
        await vscode.commands.executeCommand('fixora.toggleFormatter');
        this.broadcastState();
        break;

      case 'toggleLinter':
        await vscode.commands.executeCommand('fixora.toggleLinter');
        this.broadcastState();
        break;

      case 'toggleFeature':
        if (message.feature === 'errorLens') {
          ErrorLensManager.getInstance().toggle(message.enabled);
        } else if (message.feature === 'complexityLens') {
          ComplexityLensManager.getInstance().toggle(message.enabled);
        } else if (message.feature === 'formatter') {
          PrettierFormatter.getInstance().toggle(message.enabled);
        } else if (message.feature === 'linter') {
          RealtimeLinter.getInstance().toggle(message.enabled);
        }
        this.broadcastState();
        break;

      case 'configureApiKey':
        await vscode.commands.executeCommand('fixora.configureApiKey');
        this.broadcastState();
        break;

      case 'submitApiKey':
        if (message.apiKey && message.apiKey.trim().length > 0) {
          const cleanKey = message.apiKey.trim();
          await this._context.secrets.store(BRANDING.SECRET_KEY_GEMINI, cleanKey);
          this.setApiKeyConfigured(true);
          vscode.window.showInformationMessage('Revion: Gemini API Key securely stored.');
          this.broadcastState();
        }
        break;

      case 'switchToOllama':
        const cfg = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
        await cfg.update('provider', 'ollama', vscode.ConfigurationTarget.Global);
        this.setApiKeyConfigured(true);
        vscode.window.showInformationMessage('Revion: Switched to Local Ollama (100% Offline).');
        this.broadcastState();
        break;

      case 'runSampleReview':
        await this.runSampleReview();
        break;

      case 'openSettings':
        vscode.commands.executeCommand('workbench.action.openSettings', BRANDING.CONFIG_SECTION);
        break;

      case 'selectModel':
        await vscode.commands.executeCommand('fixora.selectModel');
        this.broadcastState();
        break;

      case 'clearDiagnostics':
        await vscode.commands.executeCommand('fixora.clearDiagnostics');
        this._currentReview = null;
        this._activeExplanation = null;
        this._lastVerification = null;
        this._analysisStatus = 'Ready';
        this.broadcastState();
        break;

      case 'jumpToCode':
        await this.jumpToCode(message.filePath, message.line, message.column);
        break;

      case 'explainFinding':
        if (message.findingId && this._currentReview) {
          const finding = this._currentReview.findings.find((f) => f.id === message.findingId);
          if (finding) {
            await this.explainSpecificFinding(finding);
          }
        }
        break;

      case 'previewFix':
        if (message.findingId && this._currentReview) {
          const finding = this._currentReview.findings.find((f) => f.id === message.findingId);
          if (finding) {
            await FixEngine.getInstance().previewFix(finding);
          }
        }
        break;

      case 'applyFix':
        if (message.findingId && this._currentReview) {
          const finding = this._currentReview.findings.find((f) => f.id === message.findingId);
          if (finding) {
            const applied = await FixEngine.getInstance().applyFix(finding);
            if (applied) {
              this._stats.fixesAccepted += 1;
              this.persistStats();
              this.broadcastState();
            }
          }
        }
        break;

      case 'rejectFix':
        if (message.findingId) {
          this._lastVerification = {
            findingId: message.findingId,
            filePath: '',
            status: 'verification-unavailable',
            summary: 'Proposed fix discarded. No code was modified.',
            remainingIssuesCount: this._currentReview?.findings.length || 0,
            originalIssueResolved: false,
            testsExecuted: false,
            timestamp: new Date().toISOString(),
          };
          this.broadcastState();
        }
        break;

      case 'undoFix':
        if (typeof (FixEngine.getInstance() as any).undoLastFix === 'function') {
          await (FixEngine.getInstance() as any).undoLastFix();
        } else {
          await vscode.commands.executeCommand('workbench.action.files.revert');
        }
        this.broadcastState();
        break;

      case 'runVerificationTests':
        if (typeof (FixEngine.getInstance() as any).runVerificationTests === 'function') {
          const res = await (FixEngine.getInstance() as any).runVerificationTests(this._lastVerification);
          if (res) {
            this._lastVerification = res;
          }
          this.broadcastState();
        }
        break;

      case 'ignoreFinding':
        if (message.findingId && this._currentReview) {
          this._ignoredFindingIds.add(message.findingId);
          this._currentReview.findings = this._currentReview.findings.map((f) =>
            f.id === message.findingId ? { ...f, ignored: true } : f
          );
          this.broadcastState();
        }
        break;

      case 'testConnection':
        await this.testProviderConnection();
        break;

      case 'cancelChatGeneration':
        if (this._chatCts) {
          this._chatCts.cancel();
          this._chatCts.dispose();
          this._chatCts = null;
        }
        this.broadcastState(false);
        break;

      case 'attachFileToChat':
        await this.handleAttachFileToChat();
        break;

      case 'attachContextKind':
        if (typeof (ChatManager.getInstance() as any).toggleContextAttachment === 'function') {
          await (ChatManager.getInstance() as any).toggleContextAttachment(message.kind);
        }
        this.broadcastState();
        break;

      case 'removeChatContext':
        if (typeof (ChatManager.getInstance() as any).removeContextAttachment === 'function') {
          (ChatManager.getInstance() as any).removeContextAttachment(message.contextId);
        }
        this.broadcastState();
        break;

      case 'sendChatMessage':
        await this.handleUserChatMessage(message.text);
        break;

      case 'clearChat':
        this._chatMessages = [];
        try {
          ChatManager.getInstance().clearMessages();
        } catch {
          // ignore if uninitialized
        }
        this.broadcastState();
        break;

      case 'loadHistoryRun':
        if (message.recordId) {
          const history = HistoryManager.getInstance().getHistory();
          const record = history.find((h) => h.id === message.recordId);
          if (record) {
            this._currentReview = record.result;
            this._analysisStatus = `Loaded session (${record.totalIssues} issue(s))`;
            this.broadcastState();
            if (this._view) {
              this._view.webview.postMessage({
                type: 'reviewCompleted',
                data: record.result,
              });
            }
          }
        }
        break;

      case 'exportHistoryRecord':
        await this.exportHistoryRecord(message.recordId, message.format);
        break;

      case 'deleteHistoryRecord':
        if (typeof (HistoryManager.getInstance() as any).deleteRecord === 'function') {
          await (HistoryManager.getInstance() as any).deleteRecord(message.recordId);
          this.broadcastState();
        }
        break;

      case 'clearHistory':
        await HistoryManager.getInstance().clearHistory();
        this.broadcastState();
        break;
    }
  }

  /**
   * Interactive AI assistant chat handling with streaming and context injection.
   */
  private async handleUserChatMessage(userText: string): Promise<void> {
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: userText,
      timestamp: new Date().toISOString(),
    };
    this._chatMessages.push(userMsg);

    this.broadcastState(true, 'Thinking...');

    try {
      const aiManager = AIManager.getInstance();
      const isConfigured = await aiManager.isConfigured();

      if (!isConfigured) {
        const replyMsg: ChatMessage = {
          id: `asst-${Date.now()}`,
          sender: 'assistant',
          text: '⚠️ **API Key Required:** To chat with Revion, please enter your Gemini API key in the connection banner above or switch to Local Ollama.',
          timestamp: new Date().toISOString(),
        };
        this._chatMessages.push(replyMsg);
        this.broadcastState(false);
        this._view?.webview.postMessage({ type: 'chatResponse', message: replyMsg });
        return;
      }

      const chatManager = ChatManager.getInstance();
      let replyMsg = null as ChatMessage | null;
      this._chatCts?.dispose();
      this._chatCts = new vscode.CancellationTokenSource();
      const token = this._chatCts.token;
      this.broadcastState(true, 'Generating response...');

      const replyText = await chatManager.sendMessage(
        userText,
        (chunk) => {
          if (!replyMsg) {
            replyMsg = {
              id: `asst-${Date.now()}`,
              sender: 'assistant',
              text: '',
              timestamp: new Date().toISOString(),
            };
            this._chatMessages.push(replyMsg);
          }
          replyMsg.text += chunk;
          this._view?.webview.postMessage({
            type: 'chatChunk',
            messageId: replyMsg.id,
            chunk,
            fullText: replyMsg.text,
          });
        },
        token
      );

      this._chatCts?.dispose();
      this._chatCts = null;

      if (!replyMsg) {
        replyMsg = {
          id: `asst-${Date.now()}`,
          sender: 'assistant',
          text: replyText,
          timestamp: new Date().toISOString(),
        };
        this._chatMessages.push(replyMsg);
      } else {
        replyMsg.text = replyText;
      }
      this.broadcastState(false);
      this._view?.webview.postMessage({ type: 'chatResponse', message: replyMsg });
    } catch (err: any) {
      const wasCancelled = this._chatCts?.token.isCancellationRequested;
      this._chatCts?.dispose();
      this._chatCts = null;
      this._logger.warn(`Chat assistant error: ${err?.message || err}`);
      const errorMsg: ChatMessage = {
        id: `asst-${Date.now()}`,
        sender: 'assistant',
        text: wasCancelled
          ? 'Generation stopped.'
          : `Error processing request: ${err?.message || 'Check network connection or API key'}.`,
        timestamp: new Date().toISOString(),
      };
      this._chatMessages.push(errorMsg);
      this.broadcastState(false);
      this._view?.webview.postMessage({ type: 'chatResponse', message: errorMsg });
    }
  }

  /**
   * Run sample analysis on bundled demo file.
   */
  private async runSampleReview(): Promise<void> {
    try {
      const demoUri = vscode.Uri.joinPath(this._extensionUri, 'samples', 'demo.js');
      const doc = await vscode.workspace.openTextDocument(demoUri);
      await vscode.window.showTextDocument(doc);
      await vscode.commands.executeCommand('fixora.qualityReview');
    } catch (err) {
      this._logger.warn('Could not open demo.js', err);
      vscode.window.showWarningMessage('Revion: Open any code file to run an audit.');
    }
  }

  /**
   * Navigate editor directly to a specific file, line, and column.
   */
  private async jumpToCode(filePath: string, line: number, column?: number): Promise<void> {
    try {
      const uri = vscode.Uri.file(filePath);
      const document = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(document);

      const targetLine = Math.max(0, line - 1);
      const targetColumn = Math.max(0, (column || 1) - 1);
      const position = new vscode.Position(targetLine, targetColumn);
      const range = new vscode.Range(position, position);

      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    } catch (err) {
      this._logger.error(`Failed to navigate to ${filePath}:${line}`, err);
      vscode.window.showErrorMessage(`Revion: Could not open file ${filePath}`);
    }
  }

  public getCurrentReview(): ReviewResult | null {
    return this._currentReview;
  }

  /**
   * Broadcast current extension and analysis state to the webview.
   */
  public broadcastState(isLoading = false, loadingMessage?: string): void {
    if (!this._view) {
      return;
    }

    const config = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
    const providerType = config.get<'gemini' | 'ollama'>('provider', 'gemini');
    const isConfigured = this.isApiKeyConfigured();
    const rawModel = config.get<string>('model', BRANDING.DEFAULT_GEMINI_MODEL);
    const retiredModels = new Set(['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro']);
    const activeModel = retiredModels.has(rawModel) ? BRANDING.DEFAULT_GEMINI_MODEL : rawModel;
    const learningMode = config.get<boolean>('enableLearningMode', false);
    const uiMode = config.get<RevionUiMode>('uiMode', 'beginner');
    const errorLensEnabled = ErrorLensManager.getInstance()?.isEnabled() ?? true;
    const complexityLensEnabled = ComplexityLensManager.getInstance()?.isEnabled() ?? true;
    const formatterEnabled = PrettierFormatter.getInstance()?.isEnabled() ?? true;
    const linterEnabled = RealtimeLinter.getInstance()?.isEnabled() ?? true;

    // Active editor details + language/framework detection
    let activeFile: {
      name: string;
      path: string;
      line: number;
      languageName?: string;
      framework?: string;
    } | null = null;
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor && activeEditor.document) {
      const p = activeEditor.document.fileName;
      const sample = typeof activeEditor.document.getText === 'function'
        ? activeEditor.document.getText().slice(0, 2000)
        : '';
      const lang = LanguageDetector.detect(p, activeEditor.document.languageId, sample);
      activeFile = {
        name: p.split(/[\\/]/).pop() || 'Untitled',
        path: p,
        line: activeEditor.selection.active.line + 1,
        languageName: lang.name,
        framework: lang.framework,
      };
    }

    let history: any[] = [];
    try {
      history = HistoryManager.getInstance().getHistory();
    } catch {
      history = [];
    }

    let chatContextAttachments: ChatContextAttachment[] = [];
    try {
      const chatMgr = ChatManager.getInstance() as any;
      if (typeof chatMgr.getContextAttachments === 'function') {
        chatContextAttachments = chatMgr.getContextAttachments();
      }
    } catch {
      chatContextAttachments = [];
    }

    let canUndoFix = false;
    try {
      const fixMgr = FixEngine.getInstance() as any;
      if (typeof fixMgr.canUndo === 'function') {
        canUndoFix = fixMgr.canUndo();
      }
    } catch {
      canUndoFix = false;
    }

    const message: ExtensionToWebviewMessage = {
      type: 'stateUpdate',
      data: {
        isConfigured,
        providerType,
        activeModel,
        learningMode,
        uiMode,
        analysisStatus: isLoading ? loadingMessage || 'Analyzing...' : this._analysisStatus,
        activeFile,
        errorLensEnabled,
        complexityLensEnabled,
        formatterEnabled,
        linterEnabled,
        stats: this._stats,
        recentFiles: this._recentFiles,
        currentReview: this._currentReview,
        activeExplanation: this._activeExplanation,
        lastVerification: this._lastVerification,
        canUndoFix,
        history,
        chatMessages: this._chatMessages,
        chatContextAttachments,
        connectionStatus: this._connectionStatus,
        isLoading,
        loadingMessage,
        isChatStreaming: Boolean(this._chatCts),
      },
    };

    this._view.webview.postMessage(message);
  }

  public setVerificationResult(result: FixVerificationResult): void {
    this._lastVerification = result;
    if (this._view) {
      this.broadcastState(false);
      this._view.webview.postMessage({
        type: 'verificationUpdated',
        data: result,
      });
    }
  }

  public setAnalysisStatus(status: string): void {
    this._analysisStatus = status;
    this.broadcastState(false);
  }

  private async explainSpecificFinding(finding: any): Promise<void> {
    const explanation: ErrorExplanationResult = {
      whatHappened: finding.plainExplanation || finding.explanation,
      whyItHappened: finding.whyItMatters || 'Static analysis detected a pattern that may cause bugs or security risks.',
      rootCause: `${finding.title} (${finding.category}) at line ${finding.line}`,
      howToFix: finding.suggestedSolution || 'Apply the suggested fix preview or refactor safely.',
      correctedCodeSnippet: finding.suggestedFix,
      explanationOfCorrection: finding.suggestedSolution,
      conceptName: finding.conceptName,
      learningTakeaway: finding.learningNote,
      inferredCauses: [],
      confirmedCauses: [finding.title],
      relatedReferences: [],
      suggestedActions: ['Preview Fix', 'Ask AI Assistant'],
    };

    this.displayErrorExplanation(finding.title, explanation, finding.filePath, finding.line);
  }

  private async testProviderConnection(): Promise<void> {
    this.broadcastState(true, 'Testing AI connection...');
    try {
      const aiManager = AIManager.getInstance();
      const configured = await aiManager.isConfigured();
      if (!configured) {
        this._connectionStatus = { ok: false, message: 'No API key configured (or switch to Ollama).' };
        this.broadcastState(false);
        return;
      }
      const provider = await aiManager.getProvider();
      if (typeof provider.streamChat === 'function') {
        await provider.streamChat('Reply with the single word OK.', () => {});
      }
      this._connectionStatus = { ok: true, message: `Connected (${provider.displayName})` };
      vscode.window.showInformationMessage(`${BRANDING.PRODUCT_NAME}: Connection verified (${provider.displayName}).`);
    } catch (err: any) {
      this._connectionStatus = { ok: false, message: err?.message || 'Connection failed' };
      vscode.window.showErrorMessage(`${BRANDING.PRODUCT_NAME}: Connection test failed — ${err?.message || err}`);
    }
    this.broadcastState(false);
  }

  private async handleAttachFileToChat(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: 'Attach File to Revion Context',
    });
    if (picked && picked[0]) {
      const chatMgr = ChatManager.getInstance() as any;
      if (typeof chatMgr.attachFile === 'function') {
        chatMgr.attachFile(picked[0].fsPath);
      }
      this.broadcastState();
    }
  }

  private async exportHistoryRecord(recordId: string, format: 'json' | 'html'): Promise<void> {
    const historyMgr = HistoryManager.getInstance();
    const record = historyMgr.getRecordById(recordId);
    if (!record) return;

    if (format === 'html') {
      const { ReportGenerator } = await import('../reports/reportGenerator');
      await ReportGenerator.exportHtmlReport(record.result);
    } else {
      const json = historyMgr.exportToJson(recordId);
      const doc = await vscode.workspace.openTextDocument({
        content: json,
        language: 'json',
      });
      await vscode.window.showTextDocument(doc, { preview: true });
    }
  }

  public displayErrorExplanation(
    error: string,
    explanation: ErrorExplanationResult,
    filePath?: string,
    line?: number
  ): void {
    this._activeExplanation = { error, explanation, filePath, line };

    if (this._view) {
      this.broadcastState(false);
      this._view.webview.postMessage({
        type: 'errorExplained',
        data: {
          error,
          explanation,
          filePath,
          line,
        },
      });
    }
  }

  public displayReviewResult(result: ReviewResult): void {
    this._currentReview = result;
    this._analysisStatus =
      result.totalIssues === 0
        ? 'Clean (0 issues)'
        : `Complete (${result.totalIssues} issue${result.totalIssues === 1 ? '' : 's'})`;

    this._stats.totalReviews += 1;
    this._stats.totalIssuesDetected += result.totalIssues;
    this._stats.criticalCount += result.criticalCount;
    this._stats.warningCount += result.warningCount;

    for (const file of result.filesAnalyzed) {
      if (!this._recentFiles.includes(file)) {
        this._recentFiles.unshift(file);
      }
    }
    this._recentFiles = this._recentFiles.slice(0, 5);

    this.persistStats();

    if (this._view) {
      this.broadcastState(false);
      this._view.webview.postMessage({
        type: 'reviewCompleted',
        data: result,
      });
    }
  }

  public displayError(errorMessage: string): void {
    if (this._view) {
      this.broadcastState(false);
      this._view.webview.postMessage({
        type: 'reviewError',
        error: errorMessage,
      });
    }
  }

  private isApiKeyConfigured(): boolean {
    const config = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
    const provider = config.get<string>('provider', 'gemini');
    if (provider === 'ollama') {
      return true;
    }
    return this._context.workspaceState.get<boolean>('fixora.hasApiKey', false);
  }

  public setApiKeyConfigured(configured: boolean): void {
    this._context.workspaceState.update('fixora.hasApiKey', configured);
    this.broadcastState();
  }

  private loadPersistedStats(): void {
    const saved = this._context.globalState.get<SidebarStats>('fixora.sidebarStats');
    if (saved) {
      this._stats = saved;
    }
  }

  private persistStats(): void {
    this._context.globalState.update('fixora.sidebarStats', this._stats);
  }

  /**
   * Generate CSP-compliant HTML for Revion Webview.
   */
  public getHtmlForWebview(
    webview: vscode.Webview,
    isConfigured: boolean,
    activeModel: string,
    _learningMode: boolean,
    nonceOverride?: string
  ): string {
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'styles.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'dashboard.js')
    );
    const nonce = nonceOverride || getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} https: data:; font-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${styleUri}" rel="stylesheet">
  <title>${BRANDING.PRODUCT_NAME}</title>
</head>
<body>
  <div class="app-container">
    <!-- Progress Indicator Bar -->
    <div id="progress-bar" class="progress-bar-container">
      <div class="progress-bar-active" style="display: none;"></div>
    </div>

    <!-- Compact Branded Header -->
    <header class="header-bar">
      <div class="brand-section">
        <svg class="brand-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5.5 3.5h7a4.5 4.5 0 0 1 0 9h-7v8" />
          <path d="M12 12.5l6.5 8" />
          <path d="M16 4.5l3.5 3.5-3.5 3.5" stroke-width="1.8" />
        </svg>
        <span class="brand-name">${BRANDING.PRODUCT_NAME}</span>
      </div>

      <div class="header-actions">
        <div class="mode-toggle-group" role="group" aria-label="Experience Mode">
          <button id="btn-mode-beginner" class="mode-btn active" title="Simplified explanations & guided actions">Beginner</button>
          <button id="btn-mode-advanced" class="mode-btn" title="All analyzers, filters & developer tools">Advanced</button>
        </div>
        <div id="model-pill" class="model-pill" title="Click to switch AI model">
          <span id="status-dot" class="status-dot ${isConfigured ? '' : 'disconnected'}"></span>
          <span id="model-pill-text">${activeModel || BRANDING.DEFAULT_GEMINI_MODEL}</span>
        </div>
        <button id="btn-settings" class="icon-btn" title="Settings" aria-label="Settings">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
        </button>
        <button id="btn-clear-all" class="icon-btn" title="Clear Diagnostics" aria-label="Clear Diagnostics">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      </div>
    </header>

    <!-- 4-Section Navigation -->
    <nav class="segmented-nav" role="tablist" aria-label="Revion Navigation">
      <button class="nav-tab active" role="tab" aria-selected="true" data-tab="tab-overview">
        <span>Overview</span>
      </button>
      <button class="nav-tab" role="tab" aria-selected="false" data-tab="tab-issues">
        <span>Issues</span>
        <span id="issues-badge" class="nav-badge">0</span>
      </button>
      <button class="nav-tab" role="tab" aria-selected="false" data-tab="tab-assistant">
        <span>Assistant</span>
      </button>
      <button class="nav-tab" role="tab" aria-selected="false" data-tab="tab-history">
        <span>History</span>
      </button>
    </nav>

    <!-- SECTION A: Overview (Default Landing Screen) -->
    <main id="tab-overview" class="tab-panel active" role="tabpanel">
      <!-- Current File & Language Context -->
      <section class="overview-context-card">
        <div class="overview-file-row">
          <span id="overview-file-name" class="overview-filename">No file open</span>
          <span id="overview-lang-pill" class="lang-pill">Plain Text</span>
        </div>
        <div class="overview-status-row">
          <span id="overview-analysis-status">Ready to analyze</span>
          <span id="overview-line-info">Ln 1</span>
        </div>
      </section>

      <!-- One-Click Smart Analysis -->
      <section class="analyze-controls">
        <div class="analyze-row">
          <select id="analyze-scope-select" class="scope-select" aria-label="Analysis Scope">
            <option value="file">Current File</option>
            <option value="selection">Selected Code</option>
            <option value="workspace">Workspace</option>
            <option value="git-staged">Staged Changes</option>
            <option value="git-diff">Unstaged Changes</option>
          </select>
          <button id="btn-analyze-code" class="btn btn-primary-lg">Analyze Code</button>
        </div>
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <label class="cloud-ai-toggle" title="Include AI review alongside local checks">
            <input type="checkbox" id="chk-include-ai" />
            <span>Include AI deep review</span>
          </label>
          <button id="btn-goto-assistant" class="btn btn-secondary btn-sm">Ask Assistant</button>
        </div>
      </section>

      <!-- Live Counts -->
      <section class="counts-row" aria-label="Finding Counts">
        <button class="count-tile" id="tile-errors" type="button">
          <span id="count-errors" class="count-num errors">0</span>
          <span class="count-label">Errors</span>
        </button>
        <button class="count-tile" id="tile-warnings" type="button">
          <span id="count-warnings" class="count-num warnings">0</span>
          <span class="count-label">Warnings</span>
        </button>
        <button class="count-tile" id="tile-suggestions" type="button">
          <span id="count-suggestions" class="count-num suggestions">0</span>
          <span class="count-label">Suggestions</span>
        </button>
      </section>

      <!-- Guided Next Step (Beginner Mode) -->
      <div id="guided-step-banner" class="guided-step-banner">
        <strong>Next step:</strong> Open any code file and click <strong>Analyze Code</strong> to find, understand, preview, and safely fix issues.
      </div>

      <!-- Highest-Priority Finding -->
      <div id="top-finding-slot"></div>

      <!-- Advanced Tools Drawer (Visible in Advanced Mode) -->
      <section id="advanced-tools-section" class="advanced-section" style="display: none;">
        <div class="feature-card">
          <div class="feature-heading">Live Editor Engines</div>
          <div class="toggle-row">
            <div class="toggle-label">
              <span class="toggle-name">Error Lens</span>
              <span class="toggle-desc">Inline diagnostic text and line highlights</span>
            </div>
            <label class="switch" aria-label="Toggle Error Lens">
              <input type="checkbox" id="toggle-error-lens" checked />
              <span class="slider"></span>
            </label>
          </div>
          <div class="toggle-row">
            <div class="toggle-label">
              <span class="toggle-name">Complexity Lens</span>
              <span class="toggle-desc">Function complexity metrics and offline refactors</span>
            </div>
            <label class="switch" aria-label="Toggle Complexity Lens">
              <input type="checkbox" id="toggle-complexity-lens" checked />
              <span class="slider"></span>
            </label>
          </div>
          <div class="toggle-row">
            <div class="toggle-label">
              <span class="toggle-name">Real-Time Linter</span>
              <span class="toggle-desc">As-you-type checks across 12+ languages and EJS</span>
            </div>
            <label class="switch" aria-label="Toggle Real-time Linter">
              <input type="checkbox" id="toggle-linter" checked />
              <span class="slider"></span>
            </label>
          </div>
          <div class="toggle-row">
            <div class="toggle-label">
              <span class="toggle-name">Prettier Formatter</span>
              <span class="toggle-desc">Document formatting on save</span>
            </div>
            <label class="switch" aria-label="Toggle Prettier Formatter">
              <input type="checkbox" id="toggle-formatter" checked />
              <span class="slider"></span>
            </label>
          </div>
        </div>

        <div class="feature-heading">Advanced Tools</div>
        <div class="actions-grid">
          <button id="btn-review-file" class="btn btn-secondary">Review Current File</button>
          <button id="btn-review-selection" class="btn btn-secondary">Review Selection</button>
          <button id="btn-security-scan" class="btn btn-secondary">Security Audit (OWASP)</button>
          <button id="btn-complexity-audit" class="btn btn-secondary">Code Health Audit</button>
          <button id="btn-review-workspace" class="btn btn-secondary">Review Workspace</button>
          <button id="btn-review-git" class="btn btn-secondary">Review Git Changes</button>
          <button id="btn-explain-terminal" class="btn btn-secondary">Explain Terminal Error</button>
          <button id="btn-format-document" class="btn btn-secondary">Format Document</button>
          <button id="btn-generate-tests" class="btn btn-secondary">Generate Tests</button>
          <button id="btn-review-pr" class="btn btn-secondary">Review GitHub PR</button>
          <button id="btn-audit-deps" class="btn btn-secondary">Check Dependencies</button>
          <button id="btn-workspace-health" class="btn btn-secondary">Workspace Report</button>
        </div>
        <div style="display: flex; gap: 6px;">
          <button id="btn-install-hook" class="btn btn-secondary btn-full btn-sm">Install Pre-Commit Guard</button>
          <button id="btn-export-report" class="btn btn-secondary btn-full btn-sm">Export HTML Report</button>
        </div>
      </section>
    </main>

    <!-- SECTION B: Issues (Find -> Explain -> Preview -> Fix -> Verify) -->
    <main id="tab-issues" class="tab-panel" role="tabpanel">
      <div id="verify-banner-slot"></div>

      <div class="findings-filter-bar" role="group" aria-label="Issue Filters">
        <button class="filter-chip active" data-filter="all">All</button>
        <button class="filter-chip" data-filter="critical">Error</button>
        <button class="filter-chip" data-filter="warning">Warning</button>
        <button class="filter-chip" data-filter="suggestion">Suggestion</button>
        <button class="filter-chip" data-filter="security">Security</button>
        <button class="filter-chip" data-filter="performance">Performance</button>
      </div>

      <div id="findings-list">
        <div class="empty-box">
          <div>No active issues detected</div>
          <div style="font-size: 10.5px; margin-top: 4px; opacity: 0.7;">Click <strong>Analyze Code</strong> in Overview to check your code.</div>
        </div>
      </div>
    </main>

    <!-- SECTION C: Assistant (Context-Aware AI Chat) -->
    <main id="tab-assistant" class="tab-panel" role="tabpanel">
      <!-- First-Run Onboarding Banner -->
      <section id="onboarding-card" class="onboarding-card" style="display: ${isConfigured ? 'none' : 'block'};">
        <h2 class="onboarding-title">Connect AI Provider</h2>
        <p class="onboarding-text">Connect a Google Gemini API key or switch to Local Ollama for AI explanations and chat.</p>
        <div class="onboarding-input-group">
          <input type="password" id="input-api-key" class="onboarding-input" placeholder="AIzaSy... (Gemini API Key)" aria-label="Gemini API Key" />
          <button id="btn-connect-key" class="btn btn-sm">Connect</button>
        </div>
        <div class="onboarding-actions">
          <button id="btn-use-ollama" class="btn btn-secondary btn-sm">Use Local Ollama (Offline)</button>
          <button id="btn-try-sample" class="btn btn-secondary btn-sm">Try Sample Code</button>
        </div>
      </section>

      <!-- Provider Connection Status Bar -->
      <div class="assistant-status-bar">
        <span id="assistant-provider-status">Model: ${activeModel || BRANDING.DEFAULT_GEMINI_MODEL}</span>
        <div style="display: flex; gap: 4px;">
          <button id="btn-test-connection" class="btn btn-secondary btn-sm" style="padding: 2px 6px; font-size: 10px;">Test</button>
          <button id="btn-clear-chat" class="btn btn-secondary btn-sm" style="padding: 2px 6px; font-size: 10px;">Clear</button>
        </div>
      </div>

      <!-- Active File Context & Removable Context Pills -->
      <div id="context-chip" class="context-chip" style="display: none;">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
        </svg>
        <span id="context-file-name" class="context-file-name">No active file</span>
      </div>

      <div id="context-pills-bar" class="context-pills-bar"></div>

      <div class="attach-btn-row">
        <button id="btn-attach-file" class="btn btn-secondary btn-sm" style="font-size: 10px; padding: 2px 6px;">+ Attach File</button>
        <button id="btn-attach-diff" class="btn btn-secondary btn-sm" style="font-size: 10px; padding: 2px 6px;">+ Git Diff</button>
        <button id="btn-attach-diag" class="btn btn-secondary btn-sm" style="font-size: 10px; padding: 2px 6px;">+ Errors</button>
      </div>

      <!-- Chat Stream -->
      <div id="chat-stream" class="chat-stream">
        <div class="chat-welcome empty-box">
          <p><strong>Ask Revion about your code.</strong></p>
          <p style="font-size: 11px; opacity: 0.75;">Ask about bugs, security risks, or errors in your open file or selection.</p>
        </div>
      </div>

      <!-- Quick Prompt Pills -->
      <div class="prompt-chips-row">
        <button class="prompt-chip" data-prompt="Explain this code in simple language">Explain Code</button>
        <button class="prompt-chip" data-prompt="Why is there an error here and how do I fix it?">Ask Error</button>
        <button class="prompt-chip" data-prompt="Find potential bugs and suggest a safer implementation">Find Bugs</button>
        <button class="prompt-chip" data-prompt="Generate unit tests for the selected code">Generate Tests</button>
      </div>

      <!-- Prompt Composer -->
      <div class="composer-box">
        <textarea id="composer-textarea" class="composer-textarea" placeholder="Ask a question about your code... (Enter to send, Shift+Enter for newline)" rows="1" aria-label="Revion Prompt"></textarea>
        <div class="composer-footer">
          <span style="font-size: 10px; color: var(--revion-muted);">Context-aware</span>
          <div style="display: flex; gap: 4px;">
            <button id="btn-cancel-chat" class="btn btn-secondary btn-sm" style="display: none;">Cancel</button>
            <button id="btn-send-message" class="btn btn-sm">Send</button>
          </div>
        </div>
      </div>
    </main>

    <!-- SECTION D: History -->
    <main id="tab-history" class="tab-panel" role="tabpanel">
      <div class="history-controls">
        <input type="text" id="history-search" class="history-search" placeholder="Search files or issues..." aria-label="Search review history" />
        <select id="history-filter" class="scope-select" style="min-width: 82px;" aria-label="Filter review history">
          <option value="all">All</option>
          <option value="critical">Errors</option>
          <option value="warning">Warnings</option>
        </select>
        <button id="btn-clear-history" class="btn btn-secondary btn-sm">Clear</button>
      </div>
      <div id="history-list">
        <div class="empty-box">No past review runs recorded yet.</div>
      </div>
    </main>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
