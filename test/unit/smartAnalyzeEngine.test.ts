import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as vscode from 'vscode';
import { SmartAnalyzeEngine } from '../../src/core/smartAnalyzeEngine';
import { BugDetector } from '../../src/core/bugDetector';
import { AnalyzerManager } from '../../src/analyzers/analyzerManager';

describe('SmartAnalyzeEngine (One-Click Smart Analysis)', () => {
  let mockAiManager: any;
  let mockSidebar: any;
  let mockHistory: any;
  let engine: SmartAnalyzeEngine;

  beforeEach(() => {
    (SmartAnalyzeEngine as any).instance = undefined;
    (BugDetector as any).instance = undefined;
    mockAiManager = {
      isConfigured: vi.fn().mockResolvedValue(false),
      reviewCode: vi.fn(),
    };
    BugDetector.initialize(mockAiManager);
    vi.spyOn(AnalyzerManager.getInstance(), 'runStaticAnalysis').mockResolvedValue([]);

    mockSidebar = {
      broadcastState: vi.fn(),
      displayReviewResult: vi.fn(),
      displayError: vi.fn(),
      setAnalysisStatus: vi.fn(),
    };
    mockHistory = {
      addRecord: vi.fn().mockResolvedValue(undefined),
    };
    engine = SmartAnalyzeEngine.initialize(mockAiManager, mockSidebar, mockHistory);
  });

  it('should analyze a JavaScript file offline first, attach documentVersion, and deduplicate overlapping rules', async () => {
    const code = `
function check(x) {
  if (x == 1) {
    try { doSomething(); } catch (e) {}
  }
}
`;
    const lines = code.split(/\r?\n/);
    const mockDoc: any = {
      uri: vscode.Uri.file('src/app.js'),
      fileName: 'src/app.js',
      languageId: 'javascript',
      version: 7,
      lineCount: lines.length,
      getText: () => code,
      lineAt: (i: number) => ({ text: lines[i] || '' }),
    };

    const result = await engine.analyzeDocument(mockDoc, { includeAi: false });
    expect(result).not.toBeNull();
    expect(result!.totalIssues).toBeGreaterThanOrEqual(2);
    expect(result!.findings[0].documentVersion).toBe(7);
    expect(result!.findings[0].plainExplanation).toBeTruthy();
    expect(mockAiManager.reviewCode).not.toHaveBeenCalled();
    expect(mockSidebar.displayReviewResult).toHaveBeenCalledTimes(1);
    expect(mockHistory.addRecord).toHaveBeenCalledTimes(1);
  });

  it('should deduplicate duplicate loose-equality findings from static and AI analyzers', () => {
    const deduped = engine.deduplicateAndPrioritize([
      {
        id: 'lint-1',
        title: 'Expected === instead saw ==',
        severity: 'warning',
        category: 'bug',
        filePath: 'a.js',
        line: 4,
        explanation: 'Use ===',
        whyItMatters: 'Coercion',
        suggestedSolution: 'Use ===',
        confidence: 0.9,
        source: 'static',
      },
      {
        id: 'ai-1',
        title: 'Loose Equality Coercion (==)',
        severity: 'warning',
        category: 'bug',
        filePath: 'a.js',
        line: 4,
        explanation: 'Loose equality can coerce types.',
        whyItMatters: 'Bugs',
        suggestedSolution: 'Use ===',
        suggestedFix: 'if (x === 1)',
        confidence: 0.95,
        source: 'ai',
      },
    ]);

    expect(deduped.length).toBe(1);
    expect(deduped[0].source).toBe('combined');
    expect(deduped[0].suggestedFix).toBe('if (x === 1)');
  });

  it('should sort findings by severity descending (critical before warning before info)', () => {
    const sorted = engine.deduplicateAndPrioritize([
      {
        id: 'i1',
        title: 'Minor style hint',
        severity: 'info',
        category: 'quality',
        filePath: 'a.js',
        line: 2,
        explanation: 'Hint',
        whyItMatters: 'Readability',
        suggestedSolution: 'Clean up',
        confidence: 0.8,
        source: 'static',
      },
      {
        id: 'c1',
        title: 'SQL Injection Vulnerability',
        severity: 'critical',
        category: 'security',
        filePath: 'a.js',
        line: 10,
        explanation: 'Unsafe query',
        whyItMatters: 'Data breach',
        suggestedSolution: 'Use parameterized queries',
        confidence: 0.99,
        source: 'static',
      },
      {
        id: 'w1',
        title: 'Empty catch',
        severity: 'warning',
        category: 'bug',
        filePath: 'a.js',
        line: 5,
        explanation: 'Swallowed',
        whyItMatters: 'Hidden failure',
        suggestedSolution: 'Log error',
        confidence: 0.9,
        source: 'static',
      },
    ]);

    expect(sorted.map((f) => f.severity)).toEqual(['critical', 'warning', 'info']);
  });
});
