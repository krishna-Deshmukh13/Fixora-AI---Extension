import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { AIManager } from '../ai/aiManager';
import { SidebarProvider } from '../providers/sidebarProvider';
import { HistoryManager } from '../history/historyManager';
import { BugDetector } from './bugDetector';
import { WorkspaceReviewEngine } from './workspaceReviewEngine';
import { AnalyzerManager } from '../analyzers/analyzerManager';
import { SecretDetector } from '../security/secretDetector';
import { DiagnosticManager } from '../diagnostics/diagnosticManager';
import { LanguageDetector, LanguageInfo } from '../utils/languageDetector';
import { FileUtils } from '../utils/fileUtils';
import { Logger } from '../utils/logger';
import { BRANDING } from '../constants/branding';
import { ReviewFinding, ReviewResult, ReviewScope } from '../types';

export interface SmartAnalyzeOptions {
  scope?: ReviewScope;
  includeAi?: boolean;
}

export interface ProjectContextSummary {
  language: LanguageInfo;
  projectTools: string[];
}

/**
 * Unified One-Click Smart Analysis Engine for Revion 2.0.
 *
 * Orchestrates:
 * - Automatic language, framework, and project tooling detection
 * - Fast local static, EJS/mixed-template, and security checks first
 * - Optional user-initiated cloud/Ollama AI deep analysis
 * - Finding deduplication, prioritization, documentVersion stamping, and plain-English enrichment
 */
export class SmartAnalyzeEngine {
  private static instance: SmartAnalyzeEngine;
  private logger = Logger.getInstance();

  private constructor(
    private readonly aiManager: AIManager,
    private readonly sidebarProvider: SidebarProvider,
    private readonly historyManager: HistoryManager
  ) {}

  public static initialize(
    aiManager: AIManager,
    sidebarProvider: SidebarProvider,
    historyManager: HistoryManager
  ): SmartAnalyzeEngine {
    if (!SmartAnalyzeEngine.instance) {
      SmartAnalyzeEngine.instance = new SmartAnalyzeEngine(
        aiManager,
        sidebarProvider,
        historyManager
      );
    }
    return SmartAnalyzeEngine.instance;
  }

  public static getInstance(): SmartAnalyzeEngine {
    if (!SmartAnalyzeEngine.instance) {
      throw new Error('SmartAnalyzeEngine must be initialized before use.');
    }
    return SmartAnalyzeEngine.instance;
  }

  /**
   * Detects active workspace tooling (ESLint, TypeScript, Vitest, Jest, Pytest, Express, etc.).
   */
  public detectProjectTooling(filePath: string, vscodeLangId?: string, code?: string): ProjectContextSummary {
    const language = LanguageDetector.detect(filePath, vscodeLangId, code);
    const tools: string[] = [];

    const folders = vscode.workspace.workspaceFolders;
    const root = folders && folders.length > 0 ? folders[0].uri.fsPath : '';

    if (root && fs.existsSync(root)) {
      if (fs.existsSync(path.join(root, 'tsconfig.json'))) tools.push('TypeScript');
      if (
        fs.existsSync(path.join(root, '.eslintrc.json')) ||
        fs.existsSync(path.join(root, '.eslintrc.js')) ||
        fs.existsSync(path.join(root, 'eslint.config.js'))
      ) {
        tools.push('ESLint');
      }
      if (fs.existsSync(path.join(root, 'vitest.config.ts')) || fs.existsSync(path.join(root, 'vitest.config.js'))) {
        tools.push('Vitest');
      }
      if (fs.existsSync(path.join(root, 'jest.config.js')) || fs.existsSync(path.join(root, 'jest.config.ts'))) {
        tools.push('Jest');
      }
      if (fs.existsSync(path.join(root, 'pytest.ini')) || fs.existsSync(path.join(root, 'pyproject.toml'))) {
        tools.push('Pytest');
      }
      const pkgPath = path.join(root, 'package.json');
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          if (deps.express) tools.push('Express');
          if (deps.ejs) tools.push('EJS');
          if (deps.react) tools.push('React');
        } catch {
          // ignore unreadable package.json
        }
      }
    }

    return { language, projectTools: [...new Set(tools)] };
  }

  /**
   * Main entry point for one-click "Analyze Code".
   */
  public async analyze(options: SmartAnalyzeOptions = {}): Promise<ReviewResult | null> {
    const scope: ReviewScope = options.scope || 'file';
    const includeAi = Boolean(options.includeAi);

    if (scope === 'workspace') {
      return await WorkspaceReviewEngine.getInstance().reviewWorkspace(30);
    }
    if (scope === 'git-staged') {
      return await WorkspaceReviewEngine.getInstance().reviewGitChanges(true);
    }
    if (scope === 'git-diff') {
      return await WorkspaceReviewEngine.getInstance().reviewGitChanges(false);
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor || !editor.document) {
      vscode.window.showWarningMessage(
        `${BRANDING.PRODUCT_NAME}: Open a source file first to analyze code.`
      );
      return null;
    }

    const doc = editor.document;
    const isSelection = scope === 'selection' && !editor.selection.isEmpty;
    const selectionRange = isSelection ? editor.selection : undefined;

    return await this.analyzeDocument(doc, { selectionRange, includeAi });
  }

  /**
   * Runs smart local-first analysis on a document (or selected range), optionally enriched with AI.
   */
  public async analyzeDocument(
    doc: vscode.TextDocument,
    opts: { selectionRange?: vscode.Range; includeAi?: boolean } = {}
  ): Promise<ReviewResult | null> {
    const startTime = Date.now();
    const filePath = doc.fileName || doc.uri?.fsPath || 'untitled';
    const isSelection = Boolean(opts.selectionRange && !opts.selectionRange.isEmpty);

    if (FileUtils.isFileExcluded(filePath)) {
      vscode.window.showInformationMessage(
        `${BRANDING.PRODUCT_NAME}: "${path.basename(filePath)}" is excluded by settings.`
      );
      return null;
    }

    const code = isSelection ? doc.getText(opts.selectionRange) : doc.getText();
    if (!code || !code.trim()) {
      vscode.window.showWarningMessage(`${BRANDING.PRODUCT_NAME}: Nothing to analyze in empty code.`);
      return null;
    }

    const contextSummary = this.detectProjectTooling(filePath, doc.languageId, code);
    const langInfo = contextSummary.language;
    const docVersion = typeof doc.version === 'number' ? doc.version : undefined;
    const lineOffset = isSelection && opts.selectionRange ? opts.selectionRange.start.line : 0;

    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `${BRANDING.PRODUCT_NAME}: Analyzing ${path.basename(filePath)}`,
        cancellable: true,
      },
      async (progress, token) => {
        this.sidebarProvider.broadcastState(true, `Analyzing ${langInfo.name}...`);
        progress.report({ message: `Running local checks (${langInfo.name})...` });

        try {
          const bugDetector = BugDetector.getInstance();

          // 1. Local deterministic bug + EJS/mixed-language checks
          const deterministic = bugDetector.runDeterministicBugChecks(code, filePath, langInfo.id);

          // 2. Local exposed secrets scan
          const secrets = SecretDetector.scan(code, filePath);

          // 3. External project linter if installed & workspace trusted (skip noisy htmlhint on .ejs templates)
          let externalFindings: ReviewFinding[] = [];
          if (!token.isCancellationRequested && langInfo.id !== 'ejs') {
            try {
              externalFindings = await AnalyzerManager.getInstance().runStaticAnalysis(
                filePath,
                code,
                langInfo.id
              );
            } catch {
              externalFindings = [];
            }
          }

          let combinedFindings = this.deduplicateAndPrioritize([
            ...deterministic,
            ...secrets,
            ...externalFindings,
          ]);

          let providerName = `${BRANDING.PRODUCT_NAME} Local Intelligence`;
          let modelName = contextSummary.projectTools.length > 0
            ? contextSummary.projectTools.join(' + ')
            : langInfo.name;

          // 4. Optional user-initiated AI deep review
          if (opts.includeAi && !token.isCancellationRequested) {
            const configured = await this.aiManager.isConfigured();
            if (configured) {
              progress.report({ message: 'Running AI deep review...' });
              try {
                const config = vscode.workspace.getConfiguration(BRANDING.CONFIG_SECTION);
                const learningMode = config.get<boolean>('enableLearningMode', false);
                const aiResult = await this.aiManager.reviewCode(
                  {
                    code,
                    filePath,
                    languageId: langInfo.id,
                    learningMode,
                    staticFindings: combinedFindings,
                  },
                  token
                );
                providerName = aiResult.providerName;
                modelName = aiResult.modelName;
                combinedFindings = this.deduplicateAndPrioritize([
                  ...combinedFindings,
                  ...aiResult.findings,
                ]);
              } catch (aiErr: any) {
                if (token.isCancellationRequested) {
                  throw aiErr;
                }
                this.logger.warn(`AI enrichment skipped cleanly: ${aiErr?.message || aiErr}`);
              }
            }
          }

          // 5. Adjust line coordinates for selection scope, stamp documentVersion & plain-English text
          const lines = code.split(/\r?\n/);
          const finalizedFindings = combinedFindings.map((f) => {
            const adjustedLine = lineOffset + (f.line || 1);
            const adjustedEndLine =
              f.endLine !== undefined ? lineOffset + f.endLine : undefined;
            const rawLineSnippet =
              f.originalCodeSnippet ||
              f.evidence ||
              (lines[Math.max(0, (f.line || 1) - 1)] || '').trim();
            return {
              ...f,
              line: adjustedLine,
              endLine: adjustedEndLine,
              documentVersion: docVersion,
              originalCodeSnippet: rawLineSnippet,
              plainExplanation: f.plainExplanation || this.toPlainEnglish(f),
            };
          });

          const criticalCount = finalizedFindings.filter((f) => f.severity === 'critical').length;
          const warningCount = finalizedFindings.filter((f) => f.severity === 'warning').length;
          const infoCount = finalizedFindings.filter(
            (f) => f.severity === 'info' || f.severity === 'hint'
          ).length;

          const result: ReviewResult = {
            summary:
              finalizedFindings.length === 0
                ? `No issues detected in ${path.basename(filePath)} (${langInfo.name}).`
                : `Found ${finalizedFindings.length} issue(s) in ${path.basename(filePath)} (${criticalCount} error(s), ${warningCount} warning(s), ${infoCount} suggestion(s)).`,
            findings: finalizedFindings,
            durationMs: Date.now() - startTime,
            filesAnalyzed: [filePath],
            providerName,
            modelName,
            timestamp: new Date().toISOString(),
            totalIssues: finalizedFindings.length,
            criticalCount,
            warningCount,
            infoCount,
          };

          this.sidebarProvider.displayReviewResult(result);
          const docUri = doc.uri || vscode.Uri.file(filePath);
          DiagnosticManager.getInstance().publishFindings(docUri, result.findings);
          await this.historyManager.addRecord(result);

          return result;
        } catch (err: any) {
          if (token.isCancellationRequested) {
            this.sidebarProvider.setAnalysisStatus('Analysis cancelled');
            return null;
          }
          const msg = err?.message || 'Analysis failed.';
          this.sidebarProvider.displayError(msg);
          vscode.window.showErrorMessage(`${BRANDING.PRODUCT_NAME}: ${msg}`);
          return null;
        }
      }
    );
  }

  /**
   * Deduplicates overlapping findings across multiple analyzers and sorts by severity + line.
   */
  public deduplicateAndPrioritize(findings: ReviewFinding[]): ReviewFinding[] {
    const dedupMap = new Map<string, ReviewFinding>();

    for (const f of findings) {
      const rawTitle = f.title.toLowerCase();
      const normalizedTitle = rawTitle.replace(/[^a-z0-9]+/g, ' ').trim();
      const canonicalBucket =
        rawTitle.includes('==') || rawTitle.includes('equality') || rawTitle.includes('eqeqeq')
          ? 'loose-eq'
          : normalizedTitle.includes('alt')
            ? 'img-alt'
            : normalizedTitle.includes('catch')
              ? 'empty-catch'
              : normalizedTitle;

      const key = `${f.filePath}:${f.line}:${f.category}:${canonicalBucket}`;
      const existing = dedupMap.get(key);
      if (!existing) {
        dedupMap.set(key, { ...f });
      } else {
        // Merge AI/combined enrichment without creating duplicates
        if (existing.source !== f.source) {
          existing.source = 'combined';
          existing.confidence = Math.max(existing.confidence, f.confidence, 0.98);
        }
        if (!existing.suggestedFix && f.suggestedFix) {
          existing.suggestedFix = f.suggestedFix;
        }
      }
    }

    const severityWeight: Record<string, number> = {
      critical: 4,
      warning: 3,
      info: 2,
      hint: 1,
    };

    return Array.from(dedupMap.values()).sort((a, b) => {
      const wDiff = (severityWeight[b.severity] || 0) - (severityWeight[a.severity] || 0);
      if (wDiff !== 0) return wDiff;
      if ((b.confidence || 0) !== (a.confidence || 0)) {
        return (b.confidence || 0) - (a.confidence || 0);
      }
      return (a.line || 0) - (b.line || 0);
    });
  }

  private toPlainEnglish(f: ReviewFinding): string {
    if (f.category === 'security') {
      return `Potential security risk: ${f.explanation}`;
    }
    if (f.category === 'performance') {
      return `This code may slow down execution: ${f.explanation}`;
    }
    return f.explanation;
  }
}
