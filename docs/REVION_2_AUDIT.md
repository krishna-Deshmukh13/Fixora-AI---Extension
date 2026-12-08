# Revion 2.0 — Phase A Audit & Defect Reproduction Report

**Repository:** `https://github.com/krishna-Deshmukh13/Fixora-AI---Extension`  
**Branch:** `feature/revion-2-smart-code-intelligence` (branched from `rebuild/revion-professional` @ `6838fe8`)  
**Extension Identity:** `FixoraFoundation.fixora-ai` (`name: "fixora-ai"`, `publisher: "FixoraFoundation"`)  
**Baseline Test Run:** 39 test files, 200 tests passed (`npm test`).

---

## 1. Reproduced Defects & Architectural Gaps

### 1.1 EJS & Mixed-Language Template False Positives
- **Location:** `src/utils/languageDetector.ts`, `src/linter/realtimeLinter.ts` (lines 515–600), `src/core/bugDetector.ts` (lines 270–288).
- **Reproduced Root Causes:**
  1. `.ejs` files were missing from `LanguageDetector.EXTENSION_MAP` and `'ejs'` was missing from `SUPPORTED_LINTER_LANGUAGES`.
  2. When VS Code opens `.ejs` as `html` or `ejs`, `RealtimeLinter.lintHtml` inspects line-by-line with `/<([a-zA-Z0-9_-]+)(?:\s+[^>]*)?(?<!\/)>/g`:
     - Multi-line HTML tags such as `<img\n  alt="<%= listing.title %>"\n/>` fail line-by-line matching.
     - Expressions inside attributes (`alt="<%= val > 0 ? 'a' : 'b' %>"`) cause premature `>` tag closure matching.
     - Conditional/loop EJS branches (`<% if (x) { %><div><% } else { %><div><% } %></div>`) push two `<div>` entries onto `tagStack` and pop only one, emitting false-positive `"Unexpected closing tag '</div>'"` errors.
     - Embedded `<script>` / `<style>` / `<% ... %>` regions were not separated from HTML tag balancing.

### 1.2 Duplicate & Inaccurate Diagnostics
- **Location:** `src/linter/realtimeLinter.ts` (`revion-linter` collection) vs `src/core/bugDetector.ts` + `src/diagnostics/diagnosticManager.ts` (`Revion` collection).
- **Reproduced Root Cause:** Both engines scan the same file for `==`/`!=`, `no-var`, missing `alt`, etc., and emit separate VS Code diagnostics into two independent `DiagnosticCollection` instances with slightly different titles (`Expected '===' and instead saw '=='` vs `Loose Equality Coercion (==)`), causing duplicate squiggles and double entries in the Problems panel.

### 1.3 Overcrowded UI & Missing Beginner/Advanced Hierarchy
- **Location:** `src/providers/sidebarProvider.ts` (lines 641–806), `media/dashboard.js`.
- **Reproduced Issues:**
  1. Default landing tab is `Assistant` instead of an actionable `Overview`.
  2. `Review` tab exposes 10 separate action buttons and 4 toggles simultaneously without a single primary `Analyze Code` action.
  3. Technical terms (`Cyclomatic Complexity`, `OWASP`, `Pre-Commit Guard`) appear without plain-English Beginner Mode equivalents.
  4. `Issues` tab lacks `Security`, `Performance`, `Suggestion`, `Ignore`, and `Verify` controls.
  5. `Assistant` tab lacks removable context pills, file attachment picker, cancel generation, and clear connection test feedback.
  6. `History` tab lacks search, filtering, and export directly from the panel.

### 1.4 Incomplete Find → Explain → Preview → Fix → Verify Loop
- **Location:** `src/fixes/fixEngine.ts`.
- **Reproduced Gaps:**
  1. `computeModifiedText` splits by `\n` and overwrites a single line, breaking multi-line fixes.
  2. Does not record or verify `document.version` against stale edits before applying.
  3. Lacks explicit `Reject` / `Undo` actions and post-fix verification (`Diagnostics rechecked`, optional user-authorized test run, explicit verification status).

---

## 2. Backward Compatibility Commitments Preserved
- `package.json`: `"name": "fixora-ai"`, `"publisher": "FixoraFoundation"` preserved.
- All 33 existing `fixora.*` command IDs preserved; new Revion 2.0 commands added cleanly alongside them.
- Existing `fixora.*` configuration keys and `fixora.geminiApiKey` SecretStorage key preserved.
- Existing `fixora.reviewHistory` persistence format preserved and extended safely.
