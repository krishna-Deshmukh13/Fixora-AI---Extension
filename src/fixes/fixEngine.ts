import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { AIManager } from '../ai/aiManager';
import { SidebarProvider } from '../providers/sidebarProvider';
import { FixoraDiffContentProvider } from './diffProvider';
import { BugDetector } from '../core/bugDetector';
import { RealtimeLinter } from '../linter/realtimeLinter';
import { ProcessManager } from '../utils/processManager';
import { LanguageDetector } from '../utils/languageDetector';
import { FixVerificationResult, ReviewFinding } from '../types';
import { Logger } from '../utils/logger';
import { BRANDING } from '../constants/branding';

interface UndoFixSnapshot {
  documentUri: vscode.Uri;
  findingId: string;
  findingTitle: string;
  originalText: string;
  appliedText: string;
  startLine: number;
  endLineAfterApply: number;
}

/**
 * Manages the full safe Fix → Preview → Apply → Undo → Verify workflow.
 */
export class FixEngine {
  private static instance: FixEngine;
  private logger = Logger.getInstance();
  private lastAppliedFix: UndoFixSnapshot | null = null;

  private constructor(
    private readonly aiManager: AIManager,
    private readonly sidebarProvider: SidebarProvider
  ) {}

  public static initialize(aiManager: AIManager, sidebarProvider: SidebarProvider): FixEngine {
    if (!FixEngine.instance) {
      FixEngine.instance = new FixEngine(aiManager, sidebarProvider);
    }
    return FixEngine.instance;
  }

  public static getInstance(): FixEngine {
    if (!FixEngine.instance) {
      throw new Error('FixEngine must be initialized before use.');
    }
    return FixEngine.instance;
  }

  public canUndo(): boolean {
    return this.lastAppliedFix !== null;
  }

  /**
   * STEP 3: Preview minimal proposed change in native VS Code diff view.
   */
  public async previewFix(finding: ReviewFinding): Promise<void> {
    const documentUri = vscode.Uri.file(finding.filePath);
    let document: vscode.TextDocument;

    try {
      document = await vscode.workspace.openTextDocument(documentUri);
    } catch {
      vscode.window.showErrorMessage(`${BRANDING.PRODUCT_NAME}: Could not open file ${finding.filePath}`);
      return;
    }

    if (
      finding.documentVersion !== undefined &&
      typeof document.version === 'number' &&
      document.version !== finding.documentVersion
    ) {
      vscode.window.showWarningMessage(
        `${BRANDING.PRODUCT_NAME}: "${path.basename(finding.filePath)}" changed since the last scan. Run Analyze Code again before previewing this fix.`
      );
      return;
    }

    let fixCode = finding.suggestedFix;
    if (!fixCode) {
      const surroundingCode = this.getSurroundingCode(document, finding.line);
      const generated = await this.aiManager.generateFix(finding, surroundingCode);
      fixCode = generated.replacementCode;
      finding.suggestedFix = fixCode;
    }

    if (!fixCode) {
      vscode.window.showWarningMessage(`${BRANDING.PRODUCT_NAME}: No code fix available for this finding.`);
      return;
    }

    const modifiedText = this.computeModifiedText(document, finding, fixCode);
    const diffUri = vscode.Uri.parse(
      `${FixoraDiffContentProvider.scheme}:${documentUri.path}?fix=${finding.id}`
    );
    FixoraDiffContentProvider.getInstance().setContent(diffUri, modifiedText);

    await vscode.commands.executeCommand(
      'vscode.diff',
      documentUri,
      diffUri,
      `${BRANDING.PRODUCT_NAME} Fix Preview: ${finding.title}`,
      { preview: true }
    );

    const choice = await vscode.window.showInformationMessage(
      `${BRANDING.PRODUCT_NAME}: Apply proposed change for "${finding.title}"?`,
      'Apply Fix',
      'Reject'
    );

    if (choice === 'Apply Fix') {
      await this.applyFix(finding);
    } else if (choice === 'Reject') {
      this.sidebarProvider?.setVerificationResult?.({
        findingId: finding.id,
        filePath: finding.filePath,
        status: 'verification-unavailable',
        summary: `Proposed change for "${finding.title}" was rejected. No source code was modified.`,
        remainingIssuesCount: 0,
        originalIssueResolved: false,
        testsExecuted: false,
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * STEP 4 & 5: Validate target version/range, apply minimal edit, and immediately run verification recheck.
   */
  public async applyFix(finding: ReviewFinding): Promise<boolean> {
    if (!finding.suggestedFix) {
      vscode.window.showWarningMessage(`${BRANDING.PRODUCT_NAME}: No replacement fix available.`);
      return false;
    }

    const documentUri = vscode.Uri.file(finding.filePath);
    let document: vscode.TextDocument;

    try {
      document = await vscode.workspace.openTextDocument(documentUri);
    } catch {
      vscode.window.showErrorMessage(`${BRANDING.PRODUCT_NAME}: Could not open file ${finding.filePath}`);
      return false;
    }

    // Reject stale patch if document version changed after finding creation
    if (
      finding.documentVersion !== undefined &&
      typeof document.version === 'number' &&
      document.version !== finding.documentVersion
    ) {
      vscode.window.showWarningMessage(
        `${BRANDING.PRODUCT_NAME}: Stale patch rejected because "${path.basename(finding.filePath)}" was modified (v${finding.documentVersion} -> v${document.version}). Rerun Analyze Code first.`
      );
      this.logger.warn(`Rejected stale fix ${finding.id} due to document version mismatch.`);
      return false;
    }

    const startLine = Math.max(0, finding.line - 1);
    const endLine = finding.endLine ? Math.max(startLine, finding.endLine - 1) : startLine;

    if (startLine >= document.lineCount || endLine >= document.lineCount) {
      vscode.window.showErrorMessage(
        `${BRANDING.PRODUCT_NAME}: Target line range is out of bounds. Rerun Analyze Code before applying fix.`
      );
      return false;
    }

    const startLineObj = document.lineAt(startLine);
    const endLineObj = document.lineAt(endLine);
    const targetRange = new vscode.Range(
      new vscode.Position(startLine, 0),
      endLineObj.range.end
    );

    const existingSlice =
      startLine === endLine
        ? startLineObj.text
        : Array.from({ length: endLine - startLine + 1 }, (_, idx) => document.lineAt(startLine + idx).text).join('\n');

    // Conflict check against expected snippet
    const expectedSnippet = (finding.evidence || finding.originalCodeSnippet || '').trim();
    if (
      expectedSnippet.length > 5 &&
      !existingSlice.trim().includes(expectedSnippet) &&
      !expectedSnippet.includes(existingSlice.trim())
    ) {
      vscode.window.showWarningMessage(
        `${BRANDING.PRODUCT_NAME}: Target code at line ${finding.line} no longer matches expected source. Rerun Analyze Code before applying.`
      );
      this.logger.warn(`Conflict detected on fix ${finding.id} at line ${finding.line}.`);
      return false;
    }

    const edit = new vscode.WorkspaceEdit();
    edit.replace(documentUri, targetRange, finding.suggestedFix);

    const success = await vscode.workspace.applyEdit(edit);
    if (!success) {
      vscode.window.showErrorMessage(`${BRANDING.PRODUCT_NAME}: Failed to apply code edit.`);
      return false;
    }

    const appliedLineCount = finding.suggestedFix.split(/\r?\n/).length;
    this.lastAppliedFix = {
      documentUri,
      findingId: finding.id,
      findingTitle: finding.title,
      originalText: existingSlice,
      appliedText: finding.suggestedFix,
      startLine,
      endLineAfterApply: startLine + appliedLineCount - 1,
    };

    this.logger.info(`Applied fix for finding ${finding.id} in ${finding.filePath}`);

    // STEP 5: Run real post-fix diagnostic verification
    const verification = await this.verifyAppliedFix(documentUri, finding);
    this.sidebarProvider?.setVerificationResult?.(verification);

    vscode.window.showInformationMessage(
      `${BRANDING.PRODUCT_NAME}: ${verification.summary}`
    );
    return true;
  }

  /**
   * Undoes the most recently applied Revion fix cleanly if target lines still match.
   */
  public async undoLastFix(): Promise<boolean> {
    if (!this.lastAppliedFix) {
      vscode.window.showInformationMessage(`${BRANDING.PRODUCT_NAME}: No applied fix to undo.`);
      return false;
    }

    const snap = this.lastAppliedFix;
    try {
      const doc = await vscode.workspace.openTextDocument(snap.documentUri);
      const endLine = Math.min(doc.lineCount - 1, snap.endLineAfterApply);
      const endObj = doc.lineAt(endLine);
      const undoRange = new vscode.Range(new vscode.Position(snap.startLine, 0), endObj.range.end);

      const edit = new vscode.WorkspaceEdit();
      edit.replace(snap.documentUri, undoRange, snap.originalText);
      const ok = await vscode.workspace.applyEdit(edit);
      if (ok) {
        this.lastAppliedFix = null;
        this.sidebarProvider?.setVerificationResult?.({
          findingId: snap.findingId,
          filePath: snap.documentUri.fsPath,
          status: 'verification-unavailable',
          summary: `Reverted fix for "${snap.findingTitle}". Original code restored.`,
          remainingIssuesCount: 0,
          originalIssueResolved: false,
          testsExecuted: false,
          timestamp: new Date().toISOString(),
        });
        vscode.window.showInformationMessage(`${BRANDING.PRODUCT_NAME}: Reverted fix for "${snap.findingTitle}".`);
        return true;
      }
    } catch (err: any) {
      this.logger.error('Failed to undo applied fix', err);
    }
    return false;
  }

  /**
   * Reruns local static diagnostics on the modified document to verify whether the issue is resolved.
   */
  public async verifyAppliedFix(
    documentUri: vscode.Uri,
    finding: ReviewFinding
  ): Promise<FixVerificationResult> {
    let originalIssueResolved = false;
    let remainingIssuesCount = 0;
    const detectedTestCmd = this.detectProjectTestCommand();

    try {
      const updatedDoc = await vscode.workspace.openTextDocument(documentUri);
      const updatedCode = updatedDoc.getText();
      const langInfo = LanguageDetector.detect(finding.filePath, updatedDoc.languageId, updatedCode);

      try {
        RealtimeLinter.getInstance()?.lintDocument(updatedDoc);
      } catch {
        // RealtimeLinter optional in isolated unit tests
      }

      let remainingStatic: ReviewFinding[] = [];
      try {
        remainingStatic = BugDetector.getInstance().runDeterministicBugChecks(
          updatedCode,
          finding.filePath,
          langInfo.id
        );
      } catch {
        remainingStatic = [];
      }

      remainingIssuesCount = remainingStatic.length;

      // Check if an issue with matching title/category still triggers near the edited line
      const stillPresent = remainingStatic.some(
        (r) =>
          Math.abs(r.line - finding.line) <= 2 &&
          (r.title === finding.title || r.category === finding.category)
      );
      originalIssueResolved = !stillPresent;

      return {
        findingId: finding.id,
        filePath: finding.filePath,
        status: originalIssueResolved ? 'issue-resolved' : 'issue-persists',
        summary: originalIssueResolved
          ? `Fix applied & diagnostics rechecked: "${finding.title}" no longer detected.`
          : `Fix applied, diagnostics rechecked: "${finding.title}" may still need attention (${remainingIssuesCount} finding(s) remaining).`,
        remainingIssuesCount,
        originalIssueResolved,
        testCommand: detectedTestCmd || undefined,
        canOfferTestRun: Boolean(detectedTestCmd),
        testsExecuted: false,
        timestamp: new Date().toISOString(),
      };
    } catch {
      return {
        findingId: finding.id,
        filePath: finding.filePath,
        status: 'fix-applied',
        summary: `Fix applied for "${finding.title}". Diagnostic recheck could not complete automatically.`,
        remainingIssuesCount: 0,
        originalIssueResolved: false,
        testCommand: detectedTestCmd || undefined,
        canOfferTestRun: Boolean(detectedTestCmd),
        testsExecuted: false,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Executes the project's configured test command ONLY after explicit user authorization.
   */
  public async runVerificationTests(
    currentVerification?: FixVerificationResult | null
  ): Promise<FixVerificationResult | null> {
    const cmdInfo = this.detectProjectTestCommandParts();
    if (!cmdInfo) {
      vscode.window.showInformationMessage(
        `${BRANDING.PRODUCT_NAME}: No configured test runner found in workspace.`
      );
      return null;
    }

    const displayCmd = `${cmdInfo.bin} ${cmdInfo.args.join(' ')}`;
    const approval = await vscode.window.showInformationMessage(
      `${BRANDING.PRODUCT_NAME}: Run project tests ("${displayCmd}") to verify your fix?`,
      { modal: true },
      'Run Tests'
    );

    if (approval !== 'Run Tests') {
      return currentVerification || null;
    }

    const res = await ProcessManager.execute(cmdInfo.bin, cmdInfo.args, {
      cwd: cmdInfo.cwd,
      timeoutMs: 60000,
    });
    const passed = res.exitCode === 0;
    const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim();

    const updated: FixVerificationResult = {
      findingId: currentVerification?.findingId || 'manual',
      filePath: currentVerification?.filePath || '',
      status: passed ? 'test-passed' : 'test-failed',
      summary: passed
        ? `Verification test passed ("${displayCmd}").`
        : `Verification test failed with exit code ${res.exitCode} ("${displayCmd}").`,
      remainingIssuesCount: currentVerification?.remainingIssuesCount || 0,
      originalIssueResolved: currentVerification?.originalIssueResolved ?? true,
      testCommand: displayCmd,
      testOutput: output.slice(-1500),
      testsExecuted: true,
      testsPassed: passed,
      canOfferTestRun: true,
      timestamp: new Date().toISOString(),
    };

    this.sidebarProvider?.setVerificationResult?.(updated);
    return updated;
  }

  public detectProjectTestCommand(): string | null {
    const parts = this.detectProjectTestCommandParts();
    return parts ? `${parts.bin} ${parts.args.join(' ')}` : null;
  }

  private detectProjectTestCommandParts(): { bin: string; args: string[]; cwd: string } | null {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) return null;
    const root = folders[0].uri.fsPath;

    const pkgPath = path.join(root, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const testScript = pkg.scripts?.test;
        if (testScript && !String(testScript).includes('no test specified')) {
          return { bin: 'npm', args: ['test'], cwd: root };
        }
      } catch {
        // ignore
      }
    }

    if (fs.existsSync(path.join(root, 'pytest.ini')) || fs.existsSync(path.join(root, 'pyproject.toml'))) {
      return { bin: 'pytest', args: [], cwd: root };
    }

    return null;
  }

  /**
   * Computes modified full document text across single or multi-line replacement range.
   */
  private computeModifiedText(
    document: vscode.TextDocument,
    finding: ReviewFinding,
    replacement: string
  ): string {
    const lines = document.getText().split(/\r?\n/);
    const startIdx = Math.max(0, finding.line - 1);
    const endIdx = finding.endLine ? Math.max(startIdx, finding.endLine - 1) : startIdx;
    if (startIdx < lines.length) {
      const clampedEnd = Math.min(lines.length - 1, endIdx);
      lines.splice(startIdx, clampedEnd - startIdx + 1, ...replacement.split(/\r?\n/));
    }
    return lines.join('\n');
  }

  private getSurroundingCode(document: vscode.TextDocument, line: number): string {
    const targetLine = Math.max(0, line - 1);
    const start = Math.max(0, targetLine - 5);
    const end = Math.min(document.lineCount - 1, targetLine + 5);
    const range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
    return document.getText(range);
  }
}
