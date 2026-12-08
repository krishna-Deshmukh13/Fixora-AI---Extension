import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { EjsAnalyzer } from '../../src/linter/ejsAnalyzer';
import { RealtimeLinter } from '../../src/linter/realtimeLinter';
import { LanguageDetector } from '../../src/utils/languageDetector';
import { PrettierFormatter } from '../../src/formatter/prettierFormatter';

describe('EJS & Mixed-Language Template Support', () => {
  const fixtureDir = path.resolve(__dirname, '../fixtures/ejs');

  it('should detect .ejs files and Express EJS templates accurately', () => {
    const info = LanguageDetector.detect('views/listings/show.ejs', 'html', '<% layout("/layouts/boilerplate") %>');
    expect(info.id).toBe('ejs');
    expect(info.framework).toBe('express');
    expect(info.isSupported).toBe(true);
  });

  it('should produce ZERO false positives on valid-show.ejs (layouts, includes, multi-line img, loops, if/else)', () => {
    const validEjs = fs.readFileSync(path.join(fixtureDir, 'valid-show.ejs'), 'utf8');
    const findings = EjsAnalyzer.analyze(validEjs, 'views/listings/show.ejs', true);
    expect(findings).toEqual([]);
  });

  it('should handle EJS conditional branches opening alternate tags without false closing tag errors', () => {
    const conditionalEjs = `
<% if (isAdmin) { %>
  <div class="admin-panel">
<% } else { %>
  <div class="guest-panel">
<% } %>
  <span>Welcome</span>
</div>
`;
    const findings = EjsAnalyzer.analyze(conditionalEjs, 'panel.ejs', true);
    expect(findings).toEqual([]);
  });

  it('should handle comparison operators and arrow functions inside EJS expressions and HTML attributes', () => {
    const exprEjs = `
<div data-items="<%= items.filter(x => x.price > 10 && x.price < 50).length %>">
  <% if (count >= 1 && count <= 5) { %>
    <p>Small batch</p>
  <% } %>
</div>
`;
    const findings = EjsAnalyzer.analyze(exprEjs, 'expr.ejs', true);
    expect(findings).toEqual([]);
  });

  it('should ignore <script> comparison operators and HTML comments cleanly', () => {
    const mixed = `
<!-- <div>Commented out tag</div> -->
<div class="app">
  <script>
    const html = "<span>" + (a < b ? 1 : 2);
  </script>
  <p>Hello</p>
</div>
`;
    const findings = EjsAnalyzer.analyze(mixed, 'mixed.ejs', true);
    expect(findings).toEqual([]);
  });

  it('should detect genuine unmatched HTML tags in unmatched-html.ejs with accurate line numbers', () => {
    const unmatched = fs.readFileSync(path.join(fixtureDir, 'unmatched-html.ejs'), 'utf8');
    const findings = EjsAnalyzer.analyze(unmatched, 'unmatched-html.ejs', true);
    expect(findings.length).toBeGreaterThanOrEqual(1);
    expect(findings[0].title).toContain('Unclosed <p>');
    expect(findings[0].line).toBe(3);
  });

  it('should detect unclosed EJS tag syntax errors in invalid-ejs-tag.ejs', () => {
    const invalidEjs = fs.readFileSync(path.join(fixtureDir, 'invalid-ejs-tag.ejs'), 'utf8');
    const findings = EjsAnalyzer.analyze(invalidEjs, 'invalid-ejs-tag.ejs', true);
    expect(findings.length).toBeGreaterThanOrEqual(1);
    expect(findings.some((f) => f.title.includes('Unclosed EJS Tag') && f.line === 3)).toBe(true);
  });

  it('should detect unclosed EJS control braces (<% if (...) { %> without <% } %>)', () => {
    const unclosedBrace = `
<% if (user) { %>
  <p>Hello</p>
`;
    const findings = EjsAnalyzer.analyze(unclosedBrace, 'unclosed.ejs', true);
    expect(findings.some((f) => f.title.includes('Unclosed EJS Control Block'))).toBe(true);
  });

  it('should run RealtimeLinter on .ejs documents without false positives', () => {
    const validEjs = fs.readFileSync(path.join(fixtureDir, 'valid-show.ejs'), 'utf8');
    const lines = validEjs.split(/\r?\n/);
    const mockDoc: any = {
      uri: vscode.Uri.file('views/listings/show.ejs'),
      fileName: 'views/listings/show.ejs',
      languageId: 'ejs',
      lineCount: lines.length,
      getText: () => validEjs,
      lineAt: (i: number) => ({ text: lines[i] || '' }),
    };

    const diags = RealtimeLinter.getInstance().lintDocument(mockDoc);
    expect(diags).toEqual([]);
  });

  it('should not break .ejs templates with Prettier HTML formatter', async () => {
    const validEjs = fs.readFileSync(path.join(fixtureDir, 'valid-show.ejs'), 'utf8');
    const mockDoc: any = {
      getText: () => validEjs,
      languageId: 'ejs',
      fileName: 'views/listings/show.ejs',
      positionAt: (idx: number) => new vscode.Position(0, idx),
    };
    const edits = await PrettierFormatter.getInstance().provideDocumentFormattingEdits(
      mockDoc,
      { tabSize: 2, insertSpaces: true },
      {} as any
    );
    expect(edits).toEqual([]);
  });
});
