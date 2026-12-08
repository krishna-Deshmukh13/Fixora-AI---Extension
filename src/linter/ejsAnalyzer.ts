import * as vscode from 'vscode';
import { ReviewFinding } from '../types';
import { BRANDING } from '../constants/branding';

interface HtmlTagToken {
  tag: string;
  line: number;
  column: number;
  selfClosing: boolean;
  isClosing: boolean;
  hasAlt?: boolean;
  raw?: string;
}

/**
 * EJS & Mixed-Language Template Analyzer.
 *
 * Properly separates EJS scriptlets (<% %>, <%= %>, <%- %>, <%# %>),
 * HTML comments, <script>/<style> bodies, and multi-line HTML tags so that:
 * - Valid EJS expressions, attributes, includes, and if/else branches do NOT emit false-positive HTML errors.
 * - Unclosed EJS tags (<% without %>), unbalanced EJS braces, and genuine unmatched HTML tags ARE caught with accurate line numbers.
 */
export class EjsAnalyzer {
  private static readonly VOID_TAGS = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
    '!doctype',
  ]);

  /**
   * Analyzes an EJS or HTML template and returns structured ReviewFindings.
   */
  public static analyze(code: string, filePath: string, isEjsTemplate = true): ReviewFinding[] {
    const findings: ReviewFinding[] = [];
    if (!code || !code.trim()) {
      return findings;
    }

    const lines = code.split(/\r?\n/);
    const getLineCol = (offset: number): { line: number; col: number } => {
      let current = 0;
      for (let i = 0; i < lines.length; i++) {
        const lineLen = lines[i].length + 1; // +1 for newline
        if (offset < current + lineLen) {
          return { line: i + 1, col: Math.max(1, offset - current + 1) };
        }
        current += lineLen;
      }
      return { line: lines.length, col: 1 };
    };

    // Pass 1: Mask EJS blocks (<% ... %>), track unclosed EJS delimiters and brace balance
    const chars = code.split('');
    let ejsBraceBalance = 0;
    let firstUnclosedBraceLine = 1;
    let lastEjsScriptletLine = 1;

    if (isEjsTemplate) {
      let i = 0;
      while (i < code.length) {
        if (code[i] === '<' && code[i + 1] === '%') {
          const openOffset = i;
          const modifier = code[i + 2] || '';
          const openTagText =
            modifier === '=' || modifier === '-' || modifier === '#' || modifier === '_'
              ? `<%${modifier}`
              : '<%';
          const isCommentTag = modifier === '#';
          const isOutputTag = modifier === '=' || modifier === '-';

          i += openTagText.length;

          // Scan to matching %> while respecting string quotes inside EJS code
          let quote: string | null = null;
          let closed = false;
          let blockContentStart = i;

          while (i < code.length) {
            const ch = code[i];
            if (!isCommentTag) {
              if (quote) {
                if (ch === '\\') {
                  i += 2;
                  continue;
                }
                if (ch === quote) {
                  quote = null;
                }
              } else {
                if (ch === '\'' || ch === '"' || ch === '`') {
                  quote = ch;
                } else if (
                  (ch === '%' && code[i + 1] === '>') ||
                  ((ch === '-' || ch === '_') && code[i + 1] === '%' && code[i + 2] === '>')
                ) {
                  const endOffset = ch === '%' ? i + 2 : i + 3;
                  const blockBody = code.slice(blockContentStart, i);

                  // Check for common unclosed expression inside <% ... %> such as another HTML close tag immediately before newline
                  const { line: openLine, col: openCol } = getLineCol(openOffset);
                  lastEjsScriptletLine = openLine;

                  if (!isCommentTag && !isOutputTag) {
                    const braceDelta = this.countJsBraces(blockBody);
                    if (ejsBraceBalance === 0 && braceDelta > 0) {
                      firstUnclosedBraceLine = openLine;
                    }
                    ejsBraceBalance += braceDelta;
                    if (ejsBraceBalance < 0) {
                      findings.push({
                        id: `ejs-unexpected-brace-${openLine}`,
                        title: 'Unexpected Closing Brace in EJS Scriptlet',
                        severity: 'critical',
                        category: 'syntax',
                        filePath,
                        line: openLine,
                        column: openCol,
                        explanation: 'Found a closing "}" inside EJS scriptlet without a matching opening "{".',
                        plainExplanation: 'There is an extra "}" in your template logic tag that has no opening "{".',
                        whyItMatters: 'EJS templates will fail to compile and crash page rendering at runtime.',
                        suggestedSolution: 'Verify matching <% if (...) { %> and <% } %> blocks.',
                        confidence: 0.96,
                        source: 'static',
                        analyzerName: 'Revion EJS Analyzer',
                      });
                      ejsBraceBalance = 0;
                    }
                  }

                  // Mask the entire <% ... %> span with spaces (preserving newlines)
                  for (let k = openOffset; k < endOffset; k++) {
                    if (chars[k] !== '\n' && chars[k] !== '\r') {
                      chars[k] = ' ';
                    }
                  }

                  i = endOffset;
                  closed = true;
                  break;
                }
              }
            } else {
              // Comment tag ends at %>
              if (ch === '%' && code[i + 1] === '>') {
                const endOffset = i + 2;
                for (let k = openOffset; k < endOffset; k++) {
                  if (chars[k] !== '\n' && chars[k] !== '\r') {
                    chars[k] = ' ';
                  }
                }
                i = endOffset;
                closed = true;
                break;
              }
            }

            // Detect unclosed EJS tag truncated at end of line (e.g. `<%= user.name</p>`)
            if (!closed && ch === '\n' && isOutputTag) {
              const lineSegment = code.slice(blockContentStart, i);
              if (/<\/[a-zA-Z]/.test(lineSegment)) {
                const { line: openLine, col: openCol } = getLineCol(openOffset);
                findings.push({
                  id: `ejs-unclosed-tag-${openLine}`,
                  title: `Unclosed EJS Tag (${openTagText})`,
                  severity: 'critical',
                  category: 'syntax',
                  filePath,
                  line: openLine,
                  column: openCol,
                  explanation: `EJS tag "${openTagText}" on line ${openLine} is missing a closing "%>" delimiter before HTML content.`,
                  plainExplanation: `You started an EJS expression "${openTagText}" on line ${openLine} but forgot to close it with "%>".`,
                  whyItMatters: 'Causes an EJS Template SyntaxError when Express renders the view.',
                  suggestedSolution: 'Add the closing "%>" delimiter after the JavaScript expression.',
                  confidence: 0.98,
                  source: 'static',
                  analyzerName: 'Revion EJS Analyzer',
                });
                // Mask until newline so it doesn't corrupt HTML tag matching downstream
                for (let k = openOffset; k < i; k++) {
                  if (chars[k] !== '\n' && chars[k] !== '\r') {
                    chars[k] = ' ';
                  }
                }
                closed = true;
                break;
              }
            }

            i++;
          }

          if (!closed) {
            const { line: openLine, col: openCol } = getLineCol(openOffset);
            findings.push({
              id: `ejs-unclosed-eof-${openLine}`,
              title: `Unclosed EJS Tag (${openTagText})`,
              severity: 'critical',
              category: 'syntax',
              filePath,
              line: openLine,
              column: openCol,
              explanation: `EJS delimiter "${openTagText}" opened at line ${openLine} is never closed with "%>".`,
              plainExplanation: `An EJS tag "${openTagText}" on line ${openLine} was opened without a closing "%>".`,
              whyItMatters: 'Prevents the template from compiling.',
              suggestedSolution: 'Add "%>" to close the EJS block.',
              confidence: 0.99,
              source: 'static',
              analyzerName: 'Revion EJS Analyzer',
            });
            break;
          }
        } else {
          i++;
        }
      }

      if (ejsBraceBalance > 0) {
        findings.push({
          id: `ejs-unclosed-brace-${firstUnclosedBraceLine}`,
          title: 'Unclosed EJS Control Block',
          severity: 'critical',
          category: 'syntax',
          filePath,
          line: firstUnclosedBraceLine,
          column: 1,
          explanation: `Detected ${ejsBraceBalance} unclosed "{" brace(s) across EJS scriptlets (starting near line ${firstUnclosedBraceLine}, last block line ${lastEjsScriptletLine}).`,
          plainExplanation: 'An "if" or loop block in your EJS tags is missing a closing "<% } %>".',
          whyItMatters: 'EJS templates will throw a SyntaxError: Unexpected end of input.',
          suggestedSolution: 'Add the missing "<% } %>" closing scriptlet.',
          confidence: 0.95,
          source: 'static',
          analyzerName: 'Revion EJS Analyzer',
        });
      }
    }

    // Pass 2: Mask HTML comments (<!-- ... -->) and <script> / <style> inner bodies while preserving line numbers
    let maskedHtml = chars.join('');
    maskedHtml = this.maskSpan(maskedHtml, /<!--[\s\S]*?-->/g);
    maskedHtml = this.maskTagBodies(maskedHtml, 'script');
    maskedHtml = this.maskTagBodies(maskedHtml, 'style');

    // Pass 3: Multi-line HTML tag tokenization & balancing
    const tokens = this.tokenizeHtmlTags(maskedHtml, getLineCol);
    const tagStack: { tag: string; line: number; col: number }[] = [];

    // Track lines that contain EJS else branches so conditional duplicated opening tags don't stack twice
    const elseBranchRegex = /<%\s*\}\s*else\b/g;
    const elseBranchLines: number[] = [];
    if (isEjsTemplate) {
      let m: RegExpExecArray | null;
      while ((m = elseBranchRegex.exec(code)) !== null) {
        elseBranchLines.push(getLineCol(m.index).line);
      }
    }

    for (const token of tokens) {
      const lowerTag = token.tag.toLowerCase();

      // Accessibility: check <img> missing alt
      if (!token.isClosing && lowerTag === 'img' && token.hasAlt === false) {
        findings.push({
          id: `html-img-alt-${token.line}`,
          title: 'Missing Image "alt" Attribute',
          severity: 'warning',
          category: 'quality',
          filePath,
          line: token.line,
          column: token.col,
          explanation: "Images must have an 'alt' attribute for accessibility compliance (WCAG 1.1.1 / HTMLHint).",
          plainExplanation: 'Add an alt="..." description to this image so screen readers can describe it.',
          whyItMatters: 'Improves accessibility (WCAG 2.1) and provides fallback text if the image fails to load.',
          suggestedSolution: 'Add an alt="..." attribute to the <img> tag.',
          confidence: 0.94,
          source: 'static',
          analyzerName: 'Revion HTML/EJS Analyzer',
        });
      }

      // Deprecated HTML5 tags
      if (!token.isClosing && ['center', 'font', 'marquee', 'strike', 'big'].includes(lowerTag)) {
        findings.push({
          id: `html-deprecated-${lowerTag}-${token.line}`,
          title: `Obsolete HTML Tag <${lowerTag}>`,
          severity: 'warning',
          category: 'quality',
          filePath,
          line: token.line,
          column: token.col,
          explanation: `The '<${lowerTag}>' is obsolete in modern HTML5. Use modern CSS layout and styling instead.`,
          plainExplanation: `The <${lowerTag}> tag is outdated. Use modern CSS styling instead.`,
          whyItMatters: 'Deprecated elements are not guaranteed to render consistently across modern browsers.',
          suggestedSolution: 'Replace with semantic HTML and CSS classes.',
          confidence: 0.96,
          source: 'static',
          analyzerName: 'Revion HTML/EJS Analyzer',
        });
      }

      if (this.VOID_TAGS.has(lowerTag) || token.selfClosing) {
        continue;
      }

      if (!token.isClosing) {
        // Avoid double-pushing mutually exclusive EJS conditional branches (<% if %><div><% } else { %><div><% } %>)
        const hasRecentElse =
          isEjsTemplate &&
          elseBranchLines.some((elseLn) => elseLn < token.line && token.line - elseLn <= 5);
        const top = tagStack[tagStack.length - 1];
        if (hasRecentElse && top && top.tag === lowerTag) {
          continue;
        }
        tagStack.push({ tag: lowerTag, line: token.line, col: token.col });
      } else {
        const idx = this.findLastIndex(tagStack, lowerTag);
        if (idx === tagStack.length - 1) {
          tagStack.pop();
        } else if (idx !== -1) {
          // Top tag was left unclosed inside this parent
          const unclosed = tagStack[tagStack.length - 1];
          findings.push({
            id: `html-unclosed-${unclosed.tag}-${unclosed.line}`,
            title: `Unclosed <${unclosed.tag}> Tag`,
            severity: 'critical',
            category: 'syntax',
            filePath,
            line: unclosed.line,
            column: unclosed.col,
            explanation: `Tag <${unclosed.tag}> opened at line ${unclosed.line} was not closed before </${lowerTag}> at line ${token.line}.`,
            plainExplanation: `You opened <${unclosed.tag}> on line ${unclosed.line} but closed </${lowerTag}> on line ${token.line} without closing <${unclosed.tag}> first.`,
            whyItMatters: 'Broken HTML structure can break page layout and JavaScript DOM selectors.',
            suggestedSolution: `Add a closing </${unclosed.tag}> tag before line ${token.line}.`,
            confidence: 0.92,
            source: 'static',
            analyzerName: 'Revion HTML/EJS Analyzer',
          });
          tagStack.splice(idx);
        } else {
          // Unexpected closing tag with no matching opener
          findings.push({
            id: `html-unexpected-close-${lowerTag}-${token.line}`,
            title: `Unexpected Closing Tag </${lowerTag}>`,
            severity: 'critical',
            category: 'syntax',
            filePath,
            line: token.line,
            column: token.col,
            explanation: `Found closing tag </${lowerTag}> at line ${token.line} without a matching opening <${lowerTag}> tag.`,
            plainExplanation: `There is an extra </${lowerTag}> closing tag on line ${token.line} that has no opening tag.`,
            whyItMatters: 'Extra closing tags can misalign surrounding layout containers.',
            suggestedSolution: `Remove the extra </${lowerTag}> tag or add its missing opening <${lowerTag}>.`,
            confidence: 0.9,
            source: 'static',
            analyzerName: 'Revion HTML/EJS Analyzer',
          });
        }
      }
    }

    return findings;
  }

  /**
   * Converts EjsAnalyzer findings to VS Code Diagnostics cleanly.
   */
  public static toDiagnostics(
    doc: vscode.TextDocument,
    findings: ReviewFinding[]
  ): vscode.Diagnostic[] {
    return findings.map((f) => {
      const lineIdx = Math.max(0, f.line - 1);
      const colIdx = Math.max(0, (f.column || 1) - 1);
      const lineLen = typeof doc.lineAt === 'function' ? doc.lineAt(Math.min(lineIdx, Math.max(0, (doc.lineCount || 1) - 1))).text.length : 80;
      const range = new vscode.Range(
        new vscode.Position(lineIdx, Math.min(colIdx, lineLen)),
        new vscode.Position(lineIdx, Math.max(Math.min(colIdx + 1, lineLen), lineLen))
      );
      const diag = new vscode.Diagnostic(
        range,
        `${f.title}: ${f.explanation}`,
        f.severity === 'critical'
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning
      );
      diag.source = BRANDING.PRODUCT_NAME;
      diag.code = f.id;
      return diag;
    });
  }

  private static countJsBraces(jsCode: string): number {
    let delta = 0;
    let quote: string | null = null;
    for (let i = 0; i < jsCode.length; i++) {
      const ch = jsCode[i];
      if (quote) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        delta++;
      } else if (ch === '}') {
        delta--;
      }
    }
    return delta;
  }

  private static maskSpan(text: string, regex: RegExp): string {
    return text.replace(regex, (match) => match.replace(/[^\r\n]/g, ' '));
  }

  private static maskTagBodies(text: string, tagName: string): string {
    const regex = new RegExp(`(<${tagName}\\b[^>]*>)([\\s\\S]*?)(<\\/${tagName}>)`, 'gi');
    return text.replace(regex, (_full, open, body, close) => {
      return open + body.replace(/[^\r\n]/g, ' ') + close;
    });
  }

  private static tokenizeHtmlTags(
    html: string,
    getLineCol: (offset: number) => { line: number; col: number }
  ): Array<{
    tag: string;
    line: number;
    col: number;
    selfClosing: boolean;
    isClosing: boolean;
    hasAlt?: boolean;
  }> {
    const tokens: Array<{
      tag: string;
      line: number;
      col: number;
      selfClosing: boolean;
      isClosing: boolean;
      hasAlt?: boolean;
    }> = [];

    let i = 0;
    while (i < html.length) {
      if (html[i] === '<') {
        const start = i;
        const isClosing = html[i + 1] === '/';
        const nameStart = isClosing ? i + 2 : i + 1;
        const nameMatch = html.slice(nameStart).match(/^([a-zA-Z!][a-zA-Z0-9_:-]*)/);
        if (!nameMatch) {
          i++;
          continue;
        }

        const tag = nameMatch[1];
        i = nameStart + tag.length;

        // Advance to closing '>' respecting quoted attribute values
        let quote: string | null = null;
        while (i < html.length) {
          const ch = html[i];
          if (quote) {
            if (ch === quote) quote = null;
          } else {
            if (ch === '"' || ch === '\'') {
              quote = ch;
            } else if (ch === '>') {
              break;
            }
          }
          i++;
        }

        if (i < html.length && html[i] === '>') {
          const rawTag = html.slice(start, i + 1);
          const selfClosing = rawTag.trimEnd().endsWith('/>');
          const { line, col } = getLineCol(start);
          const hasAlt = tag.toLowerCase() === 'img' ? /\balt\s*=/i.test(rawTag) : undefined;
          tokens.push({ tag, line, col, selfClosing, isClosing, hasAlt });
        }
      }
      i++;
    }

    return tokens;
  }

  private static findLastIndex(stack: Array<{ tag: string }>, tag: string): number {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].tag === tag) return i;
    }
    return -1;
  }
}
