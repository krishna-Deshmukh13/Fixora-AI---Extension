import { FixVerificationResult, ReviewFinding, ReviewResult, ReviewScope } from './review';
import { ErrorExplanationResult } from './providers';
import { HistoryRecord } from '../history/historyManager';

export type RevionUiMode = 'beginner' | 'advanced';

export interface ChatContextAttachment {
  id: string;
  kind: 'active-file' | 'selection' | 'diagnostic' | 'attached-file' | 'git-diff' | 'stack-trace' | 'symbols';
  label: string;
  detail?: string;
  filePath?: string;
  preview?: string;
  removable: boolean;
}

export interface ChatMessage {
  id: string;
  role?: 'user' | 'assistant';
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  codeBlocks?: Array<{ language: string; code: string }>;
  contextSummary?: string[];
}

/**
 * Messages sent from the Webview UI to the Extension Host.
 */
export type WebviewToExtensionMessage =
  | { type: 'openDashboard' }
  | { type: 'analyzeCode'; scope?: ReviewScope; includeAi?: boolean }
  | { type: 'setUiMode'; mode: RevionUiMode }
  | { type: 'runReviewSelection' }
  | { type: 'runReviewFile' }
  | { type: 'runReviewWorkspace' }
  | { type: 'runReviewGit' }
  | { type: 'runComplexityAudit' }
  | { type: 'exportReport' }
  | { type: 'installGitHook' }
  | { type: 'formatDocument' }
  | { type: 'toggleErrorLens' }
  | { type: 'toggleComplexityLens' }
  | { type: 'toggleFormatter' }
  | { type: 'toggleLinter' }
  | { type: 'toggleFeature'; feature: 'errorLens' | 'complexityLens' | 'formatter' | 'linter'; enabled?: boolean }
  | { type: 'runSecurityScan' }
  | { type: 'runPerformanceReview' }
  | { type: 'explainTerminalError' }
  | { type: 'generateTests' }
  | { type: 'reviewPullRequest' }
  | { type: 'auditDependencies' }
  | { type: 'workspaceHealth' }
  | { type: 'clearDiagnostics' }
  | { type: 'configureApiKey' }
  | { type: 'submitApiKey'; apiKey: string }
  | { type: 'switchToOllama' }
  | { type: 'testConnection' }
  | { type: 'runSampleReview' }
  | { type: 'openSettings' }
  | { type: 'selectModel'; model?: string }
  | { type: 'toggleLearningMode'; enabled: boolean }
  | { type: 'explainFinding'; findingId: string }
  | { type: 'previewFix'; findingId: string }
  | { type: 'applyFix'; findingId: string }
  | { type: 'rejectFix'; findingId: string }
  | { type: 'undoFix' }
  | { type: 'runVerificationTests' }
  | { type: 'ignoreFinding'; findingId: string }
  | { type: 'jumpToCode'; filePath: string; line: number; column?: number }
  | { type: 'sendChatMessage'; text: string }
  | { type: 'cancelChatGeneration' }
  | { type: 'attachFileToChat' }
  | { type: 'attachContextKind'; kind: 'git-diff' | 'diagnostic' | 'symbols' }
  | { type: 'removeChatContext'; contextId: string }
  | { type: 'clearChat' }
  | { type: 'loadHistoryRun'; recordId: string }
  | { type: 'exportHistoryRecord'; recordId: string; format: 'json' | 'html' }
  | { type: 'deleteHistoryRecord'; recordId: string }
  | { type: 'clearHistory' }
  | { type: 'requestInitialState' };

/**
 * Messages sent from the Extension Host to the Webview UI.
 */
export type ExtensionToWebviewMessage =
  | {
      type: 'stateUpdate';
      data: {
        isConfigured: boolean;
        providerType: 'gemini' | 'ollama';
        activeModel: string;
        learningMode: boolean;
        uiMode: RevionUiMode;
        analysisStatus?: string;
        activeFile?: {
          name: string;
          path: string;
          line: number;
          languageName?: string;
          framework?: string;
        } | null;
        errorLensEnabled?: boolean;
        complexityLensEnabled?: boolean;
        formatterEnabled?: boolean;
        linterEnabled?: boolean;
        stats: {
          totalReviews: number;
          totalIssuesDetected: number;
          criticalCount: number;
          warningCount: number;
          fixesAccepted: number;
        };
        recentFiles: string[];
        currentReview?: ReviewResult | null;
        activeExplanation?: {
          error: string;
          explanation: ErrorExplanationResult;
          filePath?: string;
          line?: number;
        } | null;
        lastVerification?: FixVerificationResult | null;
        canUndoFix?: boolean;
        history?: HistoryRecord[];
        chatMessages?: ChatMessage[];
        chatContextAttachments?: ChatContextAttachment[];
        connectionStatus?: { ok: boolean; message: string } | null;
        isLoading: boolean;
        loadingMessage?: string;
        isChatStreaming?: boolean;
      };
    }
  | {
      type: 'reviewCompleted';
      data: ReviewResult;
    }
  | {
      type: 'reviewError';
      error: string;
    }
  | {
      type: 'chatResponse';
      message: ChatMessage;
    }
  | {
      type: 'chatChunk';
      messageId: string;
      chunk: string;
      fullText: string;
    }
  | {
      type: 'errorExplained';
      data: {
        error: string;
        explanation: ErrorExplanationResult;
        filePath?: string;
        line?: number;
      };
    }
  | {
      type: 'fixProposed';
      data: {
        finding: ReviewFinding;
        originalCode: string;
        suggestedFix: string;
      };
    }
  | {
      type: 'verificationUpdated';
      data: FixVerificationResult;
    };
