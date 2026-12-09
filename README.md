# Revion — Intelligent Code Review & Debugging

<p align="center">
  <img src="media/icon.png" width="128" height="128" alt="Revion Logo" />
</p>

<p align="center">
  <strong>Intelligent Code Review & Debugging Assistant</strong><br>
  <em>Find Bugs. Understand Errors. Fix Code. Build Better.</em>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=Revion.revion"><img src="https://img.shields.io/badge/VS%20Code%20Marketplace-Revion-007ACC.svg?style=for-the-badge&logo=visual-studio-code" alt="Visual Studio Marketplace" /></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=Revion.revion"><img src="https://img.shields.io/badge/Publisher-Revion-brightgreen.svg?style=for-the-badge" alt="Publisher Revion" /></a>
  <a href="https://github.com/krishna-Deshmukh13/Fixora-AI---Extension"><img src="https://img.shields.io/badge/Tests-219%20Passed%20(41%20Suites)-success.svg?style=for-the-badge" alt="Tests" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge" alt="License" /></a>
</p>

---

> ### 🚀 Available on the Visual Studio Code Marketplace!
> **Revion is built for VS Code developers worldwide.**  
> Install directly inside VS Code by searching for **`Revion`** in your Extensions panel (`Ctrl + Shift + X`), or run:
> ```bash
> code --install-extension Revion.revion
> ```
> 👉 **[View on VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=Revion.revion)**

---

## 🔄 The Revion Workflow (`Find → Understand → Preview → Fix → Verify`)

Revion replaces scattered lint popups and confusing menus with one guided developer workflow inside a clean 4-tab sidebar (**Overview · Issues · Assistant · History**):

1. **Find**: Run unified **Analyze Code** (`fixora.analyzeCode`) across your active file, selection, workspace, or Git changes — running fast local AST, security, and mixed-template diagnostics before optional AI review.
2. **Understand**: Open plain-English **Explain** breakdowns (What is wrong, Why it happens, Impact, Recommended solution) in **Beginner Mode**, or inspect full stack traces & metrics in **Advanced Mode**.
3. **Preview**: Inspect minimal, multi-line native VS Code side-by-side diff previews (`vscode.diff`) before touching any source code.
4. **Fix**: Apply validated patches safely with `documentVersion` conflict checks and instant 1-click **Undo**.
5. **Verify**: Automatically recheck diagnostics after applying edits and run project tests (with explicit user confirmation) to confirm resolution.

### 🗂️ Sidebar Highlights

- **Overview Tab**: Displays active file, detected language/framework (React, Express, EJS, Python, Java, etc.), Error/Warning/Suggestion totals, top priority issue, and a single primary **Analyze Code** action.
- **Issues Tab**: Prioritized findings filtered by Error, Warning, Security, Performance, or All, with inline **Explain**, **Preview Fix**, and **Ignore** controls.
- **Assistant Tab**: Context-aware AI chat (Google Gemini / local Ollama) with inspectable & removable context pills (`File`, `Problems`, `Git Diff`, `Attach File`) and client-side secret redaction.
- **History Tab**: Local timestamped analysis sessions with search, severity summaries, and clean JSON/HTML export.

---

## 📌 Executive Summary

**Revion** is a production-grade developer tool for Visual Studio Code co-authored from scratch by **Krishna Deshmukh & Nida Latif**. It eliminates the friction of juggling multiple separate extensions (Error Lens, ESLint, Prettier, CodeMetrics, and AI assistants) by unifying them into a single, cohesive, high-performance developer workspace.

Built with strict **TypeScript**, **VS Code Extension API**, and local AST parsing, Revion features **4 offline core engines** that run with zero internet latency, combined with context-aware AI code review powered by **Google Gemini** (Gemini 3.8 Flash) and local **Ollama** models.

---

## 🏗️ Architecture & Working Model

Revion operates through a responsive event-driven pipeline coordinating real-time editor events with static analysis and AI reasoning engines:

```mermaid
flowchart TD
    subgraph Editor ["Visual Studio Code Editor"]
        Doc[Active Document Events]
        Keystroke[As-You-Type Debouncer: 120ms]
        SaveEvent[On Save / Format Hook]
    end

    subgraph OfflineCores ["Offline Local Engines (100% Local, 0ms Latency)"]
        Linter[Real-Time Multi-Language Linter\nJS / TS / Python / HTML / CSS]
        Complexity[Complexity Lens Engine\nCyclomatic CC & AST Decision Metrics]
        ErrorLens[Native Error Lens Engine\nInline Decorations & Gutter Icons]
        Formatter[Prettier Formatter & Syntax Healer\nSilent Bracket & Tag Auto-Repair]
    end

    subgraph AICloud ["Context-Aware AI Layer"]
        SecretScrubber[Client-Side Privacy Scrubber\nAPI Keys / Secrets Masked]
        Gemini[Google Gemini API / Ollama Local\nGemini 3.8 Flash / Local Models]
        ExplainEngine[4-Part & Deep Error Explainer]
    end

    subgraph Presentation ["Interactive VS Code Presentation Layer"]
        InlineDeco[Inline End-of-Line Diagnostic Lens]
        RightDeco[Right-Side Function CC Badges: ⚡ CC: X]
        Lightbulb[💡 QuickFix Actions: Ctrl + .]
        SidebarUI[4-Tab Sidebar: Overview / Issues / Assistant / History]
        DiffView[Side-by-Side Diff Preview]
    end

    Doc --> Keystroke
    Doc --> SaveEvent

    Keystroke --> Linter
    Keystroke --> Complexity
    SaveEvent --> Formatter

    Linter --> ErrorLens
    Complexity --> RightDeco
    Complexity --> Lightbulb
    Linter --> Lightbulb
    ErrorLens --> InlineDeco

    Doc -.->|User Triggers Review| SecretScrubber
    SecretScrubber --> Gemini
    Gemini --> ExplainEngine
    ExplainEngine --> SidebarUI
    ExplainEngine --> DiffView
```

---

## 🌟 The 4 Built-In Powerhouses

### 1. ⚡ Native Error Lens (Inline Diagnostics)
- **Inline Message Rendering**: Renders errors, warnings, and hints directly at the end of the problematic line as you write code.
- **Line Highlighting**: Subtly illuminates line backgrounds based on diagnostic severity (Critical Red, Warning Yellow, Info Blue).
- **Status Bar Navigator**: Displays real-time error counts in the status bar with rapid navigation shortcuts:
  - `Alt + F8`: Jump to next error in file
  - `Shift + Alt + F8`: Jump to previous error in file
  - `Alt + E`: Toggle inline error lens on/off

### 2. 🧠 Code Complexity Lens & 1-Click Offline Refactoring
- **Right-Side Metrics Badges**: Automatically measures cyclomatic complexity (CC) and displays a color-coded rating on the right side of every function declaration:
  - `⚡ CC: 1-5 (Clean)` — Green
  - `⚡ CC: 6-10 (Moderate)` — Yellow
  - `⚡ CC: >10 (High Complexity)` — Red
- **Interactive Hover Cards**: Hovering reveals decision branch points, maintainability index, and a low-complexity alternative.
- **Instant Offline Refactoring (`Ctrl + .`)**: Press `Ctrl + .` on any complex function to select:
  > `💡 Revion: Replace with low-complexity alternative code (Offline Refactor: CC 14 ➔ 2)`  
  Replaces nested condition ladders with early exit guard clauses and $O(1)$ dictionary lookup tables completely offline.

### 3. 🔍 Real-Time Multi-Language Linter (As-You-Type)
Validates code on the fly without waiting for external server responses:
- **JavaScript & TypeScript**: Catches loose equalities (`eqeqeq`), obsolete `var` declarations (`no-var`), `debugger;` statements, `console.log` in production, condition assignment traps `if (x = 5)`, and unbalanced braces.
- **Python**: Catches missing colons `:` after statements, PEP 8 comparisons (`is None` vs `== None`, `== True`), and bare `except:` clauses.
- **HTML**: Detects missing `alt` attributes on `<img>` tags, deprecated HTML5 tags (`<center>`, `<font>`, `<marquee>`), unclosed tags, and mismatched closing tags.
- **CSS / SCSS**: Catches missing semicolons, unnecessary zero units (`0px` $\rightarrow$ `0`), missing dimension units on non-zero lengths (`width: 200;`), and duplicate properties.
- **1-Click QuickFixes**: Every detected lint issue provides an automated quick fix via the VS Code lightbulb.

### 4. ✨ Prettier Formatter & Silent Syntax Auto-Healer
- **Integrated Prettier**: Native opinionated formatting for JS, TS, HTML, CSS, JSON, Markdown, and YAML.
- **Silent Syntax Healer**: Automatically auto-repairs missing braces, unclosed JSX/HTML tags, and trailing stray syntax upon save or run without interrupting the developer with modal error popups.

---

## 🤖 Advanced AI Developer Workflows (Revion Intelligence)

When you need high-level architectural insight, Revion taps into **Google Gemini** (Gemini 3.8 Flash) or local **Ollama** models:
- **Interactive Context-Aware Chat**: Real-time streaming conversation panel with automatic context injection (active editor selection, surrounding lines, Problems panel diagnostics, and `@file` workspace references).
- **GitHub Pull Request Review**: Reviews open PRs directly inside VS Code by fetching unified diffs via the GitHub API, attaching findings to modified lines, and providing safe comment preview before posting.
- **Dependency Vulnerability Auditor**: Scans `package.json` and `requirements.txt` for known high-risk CVEs (Log4Shell, Prototype Pollution, SSRF, JWT RCE, Open Redirect) with evidence-backed remediation advice.
- **Automated Unit Test Generator**: Detects your project's test framework (Vitest, Jest, Pytest, JUnit) and synthesizes high-coverage unit tests with preview in a dedicated editor tab.
- **Workspace Health Dashboard**: Summarizes actual collected diagnostics, severity distribution, Cyclomatic Complexity averages, and hotspot functions without fabricated trends.
- **OWASP Security Audit**: Scans for SQL injection, Cross-Site Scripting (XSS), command injection, and insecure deserialization.
- **Guided Error Explanations**: Answers *What is wrong?*, *Why is it happening?*, *Impact*, and *Recommended solution* with verified copyable code.
- **Atomic Diff Previews**: Inspect side-by-side visual diffs before applying any change. Fixes are applied cleanly through VS Code's `WorkspaceEdit` with zero full-file overwrites.
- **100% Client-Side Secret Redaction**: All API keys, passwords, and tokens are scrubbed locally into `[REDACTED_SECRET]` before hitting the network.

---

## 🎛️ Interactive Sidebar Dashboard (Revion 2.0)

The activity bar panel follows a streamlined **Find → Understand → Preview → Fix → Verify** developer workflow with Beginner & Advanced presentation modes:

```
┌──────────────────────────────────────────────┐
│  Revion       [Beginner|Adv] [● gemini-3.8]  │
│  Overview | Issues (3) | Assistant | History │
├──────────────────────────────────────────────┤
│  show.ejs                [EJS Template] Ln 1 │
│  [ Current File ▾ ] [     Analyze Code     ] │
│  [x] Include AI deep review  [Ask Assistant] │
├──────────────────────────────────────────────┤
│   Errors: 1    Warnings: 2    Suggestions: 0 │
│  Next step: Preview a safe fix or explain.   │
└──────────────────────────────────────────────┘
```

---

## ⌨️ Command & Shortcut Reference

All commands are accessible from the Command Palette (`Ctrl + Shift + P`) under the **Revion** category:

| Command | Identifier | Shortcut |
| :--- | :--- | :--- |
| **Analyze Code (Smart Run)** | `fixora.analyzeCode` | — |
| **Review Selected Code** | `fixora.reviewSelection` | `Ctrl+Alt+R` (`Cmd+Alt+R`) |
| **Explain Selected Error** | `fixora.explainError` | `Ctrl+Alt+E` (`Cmd+Alt+E`) |
| **Toggle Error Lens** | `fixora.toggleInlineDiagnostics` | `Alt+E` |
| **Jump to Next Diagnostic** | `fixora.nextDiagnostic` | `Alt+F8` |
| **Jump to Previous Diagnostic** | `fixora.previousDiagnostic` | `Shift+Alt+F8` |
| **Format Document** | `fixora.formatDocument` | `Shift+Alt+F` |
| **Format Selection** | `fixora.formatSelection` | `Ctrl+K Ctrl+F` |
| **Generate Unit Tests** | `fixora.generateTests` | — |
| **Review GitHub Pull Request** | `fixora.reviewPullRequest` | — |
| **Audit Dependencies** | `fixora.auditDependencies` | — |
| **Workspace Health Dashboard** | `fixora.workspaceHealth` | — |
| **Toggle Complexity Lens** | `fixora.toggleComplexityLens` | — |
| **Toggle Real-time Linter** | `fixora.toggleLinter` | — |
| **Toggle Prettier Formatter** | `fixora.toggleFormatter` | — |
| **Security Audit** | `fixora.securityScan` | — |
| **Review Active File** | `fixora.reviewFile` | — |
| **Review Workspace** | `fixora.reviewWorkspace` | — |
| **Review Git Changes** | `fixora.reviewGit` | — |
| **Code Health Audit** | `fixora.qualityReview` | — |
| **Explain Terminal Error** | `fixora.explainTerminal` | — |
| **Export HTML Report** | `fixora.exportReport` | — |
| **Install Pre-Commit Hook** | `fixora.installGitHook` | — |

---

## 🧪 Rigorous Quality & Verification

Revion has been built and tested with industry-standard test-driven engineering:
- **41 Comprehensive Test Suites**
- **219 Passing Unit Tests** with 100% pass rate (including Express/EJS mixed-language fixtures, `SmartAnalyzeEngine`, `FixEngine` version/undo/verify checks, and streaming AI fallback tests)
- **Zero-Dependency VSIX Packaging**: Bundled via Esbuild into a compact standalone extension package with zero sourcemap leakage.

To run the test suite locally:
```bash
npm install
npm run compile
npm test
```

---

## 👨‍💻 Developers & Authors

Revion is co-developed and authored by **Krishna Deshmukh** and **Nida Latif**:

### 1. Krishna Deshmukh
- **Role**: Co-Author & Lead Developer
- **Email**: [krishnadeshmukh721@gmail.com](mailto:krishnadeshmukh721@gmail.com)
- **LinkedIn**: [https://www.linkedin.com/in/krishnadeshmukh13](https://www.linkedin.com/in/krishnadeshmukh13)

### 2. Nida Latif
- **Role**: Co-Author & Developer
- **Email**: [nidalatif911@gmail.com](mailto:nidalatif911@gmail.com)
- **LinkedIn**: [https://www.linkedin.com/in/nida-latif-0aa912237](https://www.linkedin.com/in/nida-latif-0aa912237)

### Project Links
- **Publisher**: `Revion` (`Revion.revion`)
- **Repository**: [https://github.com/krishna-Deshmukh13/Fixora-AI---Extension](https://github.com/krishna-Deshmukh13/Fixora-AI---Extension)

---

## 📄 License

Revion is open-source software licensed under the [MIT License](LICENSE).
