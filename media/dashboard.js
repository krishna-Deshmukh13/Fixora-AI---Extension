// Revion 2.0 — Intelligent Code Review & Debugging
// Client-side Webview Controller
(function () {
  const vscode = acquireVsCodeApi();

  let currentState = {
    isConfigured: false,
    providerType: 'gemini',
    activeModel: 'gemini-3.8-flash',
    learningMode: false,
    uiMode: 'beginner',
    analysisStatus: 'Ready to analyze',
    activeFile: null,
    stats: null,
    currentReview: null,
    activeExplanation: null,
    lastVerification: null,
    canUndoFix: false,
    history: [],
    chatMessages: [],
    chatContextAttachments: [],
    connectionStatus: null,
    isLoading: false,
    isChatStreaming: false,
    activeFilter: 'all',
    historyQuery: '',
    historyFilter: 'all',
  };

  // Header & Mode Elements
  const progressBar = document.getElementById('progress-bar');
  const modelPill = document.getElementById('model-pill');
  const modelPillText = document.getElementById('model-pill-text');
  const statusDot = document.getElementById('status-dot');
  const btnSettings = document.getElementById('btn-settings');
  const btnClearAll = document.getElementById('btn-clear-all');
  const btnModeBeginner = document.getElementById('btn-mode-beginner');
  const btnModeAdvanced = document.getElementById('btn-mode-advanced');

  // Tabs
  const navTabs = Array.from(document.querySelectorAll('.nav-tab'));
  const tabPanels = document.querySelectorAll('.tab-panel');
  const issuesBadge = document.getElementById('issues-badge');

  // Overview Elements
  const overviewFileName = document.getElementById('overview-file-name');
  const overviewLangPill = document.getElementById('overview-lang-pill');
  const overviewStatus = document.getElementById('overview-analysis-status');
  const overviewLineInfo = document.getElementById('overview-line-info');
  const scopeSelect = document.getElementById('analyze-scope-select');
  const btnAnalyzeCode = document.getElementById('btn-analyze-code');
  const chkIncludeAi = document.getElementById('chk-include-ai');
  const btnGotoAssistant = document.getElementById('btn-goto-assistant');
  const countErrors = document.getElementById('count-errors');
  const countWarnings = document.getElementById('count-warnings');
  const countSuggestions = document.getElementById('count-suggestions');
  const tileErrors = document.getElementById('tile-errors');
  const tileWarnings = document.getElementById('tile-warnings');
  const tileSuggestions = document.getElementById('tile-suggestions');
  const guidedStepBanner = document.getElementById('guided-step-banner');
  const topFindingSlot = document.getElementById('top-finding-slot');
  const advancedToolsSection = document.getElementById('advanced-tools-section');

  // Advanced Controls & Toggles
  const toggleErrorLens = document.getElementById('toggle-error-lens');
  const toggleComplexityLens = document.getElementById('toggle-complexity-lens');
  const toggleLinter = document.getElementById('toggle-linter');
  const toggleFormatter = document.getElementById('toggle-formatter');

  const btnReviewFile = document.getElementById('btn-review-file');
  const btnReviewSelection = document.getElementById('btn-review-selection');
  const btnSecurityScan = document.getElementById('btn-security-scan');
  const btnComplexityAudit = document.getElementById('btn-complexity-audit');
  const btnReviewWorkspace = document.getElementById('btn-review-workspace');
  const btnReviewGit = document.getElementById('btn-review-git');
  const btnExplainTerminal = document.getElementById('btn-explain-terminal');
  const btnFormatDoc = document.getElementById('btn-format-document');
  const btnGenerateTests = document.getElementById('btn-generate-tests');
  const btnReviewPr = document.getElementById('btn-review-pr');
  const btnAuditDeps = document.getElementById('btn-audit-deps');
  const btnWorkspaceHealth = document.getElementById('btn-workspace-health');
  const btnInstallHook = document.getElementById('btn-install-hook');
  const btnExportReport = document.getElementById('btn-export-report');

  // Issues Elements
  const verifyBannerSlot = document.getElementById('verify-banner-slot');
  const filterChips = document.querySelectorAll('.filter-chip');
  const findingsList = document.getElementById('findings-list');

  // Assistant Elements
  const onboardingCard = document.getElementById('onboarding-card');
  const inputApiKey = document.getElementById('input-api-key');
  const btnConnectKey = document.getElementById('btn-connect-key');
  const btnUseOllama = document.getElementById('btn-use-ollama');
  const btnTrySample = document.getElementById('btn-try-sample');
  const assistantProviderStatus = document.getElementById('assistant-provider-status');
  const btnTestConnection = document.getElementById('btn-test-connection');
  const btnClearChat = document.getElementById('btn-clear-chat');
  const contextChip = document.getElementById('context-chip');
  const contextFileName = document.getElementById('context-file-name');
  const contextPillsBar = document.getElementById('context-pills-bar');
  const btnAttachFile = document.getElementById('btn-attach-file');
  const btnAttachDiff = document.getElementById('btn-attach-diff');
  const btnAttachDiag = document.getElementById('btn-attach-diag');
  const chatStream = document.getElementById('chat-stream');
  const composerTextarea = document.getElementById('composer-textarea');
  const btnSendMessage = document.getElementById('btn-send-message');
  const btnCancelChat = document.getElementById('btn-cancel-chat');
  const promptChips = document.querySelectorAll('.prompt-chip');

  // History Elements
  const historySearch = document.getElementById('history-search');
  const historyFilter = document.getElementById('history-filter');
  const btnClearHistory = document.getElementById('btn-clear-history');
  const historyList = document.getElementById('history-list');

  // 1. Tab Navigation + Keyboard Support
  function switchTab(targetId) {
    navTabs.forEach((t) => {
      const active = t.getAttribute('data-tab') === targetId;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    tabPanels.forEach((p) => {
      p.classList.toggle('active', p.id === targetId);
    });
  }

  navTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-tab');
      if (target) switchTab(target);
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % navTabs.length
            : (idx - 1 + navTabs.length) % navTabs.length;
        const nextTab = navTabs[nextIdx];
        if (nextTab) {
          nextTab.focus();
          const target = nextTab.getAttribute('data-tab');
          if (target) switchTab(target);
        }
      }
    });
  });

  // 2. Header & Mode Switcher
  if (modelPill) {
    modelPill.addEventListener('click', () => vscode.postMessage({ type: 'selectModel' }));
  }
  if (btnSettings) {
    btnSettings.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
  }
  if (btnClearAll) {
    btnClearAll.addEventListener('click', () => {
      vscode.postMessage({ type: 'clearDiagnostics' });
      currentState.currentReview = null;
      currentState.lastVerification = null;
      renderFindings(null);
      renderVerificationBanner(null);
      renderOverview();
    });
  }
  if (btnModeBeginner) {
    btnModeBeginner.addEventListener('click', () => {
      currentState.uiMode = 'beginner';
      applyUiMode('beginner');
      vscode.postMessage({ type: 'setUiMode', mode: 'beginner' });
    });
  }
  if (btnModeAdvanced) {
    btnModeAdvanced.addEventListener('click', () => {
      currentState.uiMode = 'advanced';
      applyUiMode('advanced');
      vscode.postMessage({ type: 'setUiMode', mode: 'advanced' });
    });
  }

  function applyUiMode(mode) {
    const isAdv = mode === 'advanced';
    if (btnModeBeginner) btnModeBeginner.classList.toggle('active', !isAdv);
    if (btnModeAdvanced) btnModeAdvanced.classList.toggle('active', isAdv);
    if (advancedToolsSection) advancedToolsSection.style.display = isAdv ? 'block' : 'none';
    if (guidedStepBanner) guidedStepBanner.style.display = isAdv ? 'none' : 'block';
    updateBeginnerCopy(isAdv);
  }

  function updateBeginnerCopy(isAdv) {
    if (btnInstallHook) {
      btnInstallHook.textContent = isAdv ? 'Install Pre-Commit Guard' : 'Check code before committing';
    }
    if (btnSecurityScan) {
      btnSecurityScan.textContent = isAdv ? 'Security Audit (OWASP)' : 'Check for security problems';
    }
    if (btnComplexityAudit) {
      btnComplexityAudit.textContent = isAdv ? 'Code Health Audit' : 'Check code readability';
    }
  }

  // 3. Overview & One-Click Smart Analysis
  if (btnAnalyzeCode) {
    btnAnalyzeCode.addEventListener('click', () => {
      const scope = scopeSelect ? scopeSelect.value : 'file';
      const includeAi = chkIncludeAi ? chkIncludeAi.checked : false;
      vscode.postMessage({ type: 'analyzeCode', scope, includeAi });
    });
  }
  if (btnGotoAssistant) {
    btnGotoAssistant.addEventListener('click', () => switchTab('tab-assistant'));
  }

  if (tileErrors) {
    tileErrors.addEventListener('click', () => {
      setIssueFilter('critical');
      switchTab('tab-issues');
    });
  }
  if (tileWarnings) {
    tileWarnings.addEventListener('click', () => {
      setIssueFilter('warning');
      switchTab('tab-issues');
    });
  }
  if (tileSuggestions) {
    tileSuggestions.addEventListener('click', () => {
      setIssueFilter('suggestion');
      switchTab('tab-issues');
    });
  }

  // 4. Advanced Engine Toggles & Buttons
  const bindToggle = (el, feature) => {
    if (!el) return;
    el.addEventListener('change', (e) => {
      vscode.postMessage({ type: 'toggleFeature', feature, enabled: e.target.checked });
    });
  };
  bindToggle(toggleErrorLens, 'errorLens');
  bindToggle(toggleComplexityLens, 'complexityLens');
  bindToggle(toggleLinter, 'linter');
  bindToggle(toggleFormatter, 'formatter');

  const bindAction = (btn, actionType) => {
    if (!btn) return;
    btn.addEventListener('click', () => vscode.postMessage({ type: actionType }));
  };
  bindAction(btnReviewFile, 'runReviewFile');
  bindAction(btnReviewSelection, 'runReviewSelection');
  bindAction(btnSecurityScan, 'runSecurityScan');
  bindAction(btnComplexityAudit, 'runComplexityAudit');
  bindAction(btnReviewWorkspace, 'runReviewWorkspace');
  bindAction(btnReviewGit, 'runReviewGit');
  bindAction(btnExplainTerminal, 'explainTerminalError');
  bindAction(btnFormatDoc, 'formatDocument');
  bindAction(btnGenerateTests, 'generateTests');
  bindAction(btnReviewPr, 'reviewPullRequest');
  bindAction(btnAuditDeps, 'auditDependencies');
  bindAction(btnWorkspaceHealth, 'workspaceHealth');
  bindAction(btnInstallHook, 'installGitHook');
  bindAction(btnExportReport, 'exportReport');

  // 5. Onboarding Actions
  if (btnConnectKey && inputApiKey) {
    btnConnectKey.addEventListener('click', () => {
      const key = inputApiKey.value.trim();
      if (!key) {
        inputApiKey.focus();
        return;
      }
      vscode.postMessage({ type: 'submitApiKey', apiKey: key });
      inputApiKey.value = '';
    });
  }
  bindAction(btnUseOllama, 'switchToOllama');
  bindAction(btnTrySample, 'runSampleReview');

  // 6. Assistant Actions & Chat
  bindAction(btnTestConnection, 'testConnection');
  if (btnClearChat) {
    btnClearChat.addEventListener('click', () => {
      if (chatStream) {
        chatStream.innerHTML =
          '<div class="chat-welcome empty-box"><p><strong>Ask Revion about your code.</strong></p><p style="font-size: 11px; opacity: 0.75;">Ask about bugs, security risks, or errors in your open file or selection.</p></div>';
      }
      vscode.postMessage({ type: 'clearChat' });
    });
  }
  bindAction(btnAttachFile, 'attachFileToChat');
  if (btnAttachDiff) {
    btnAttachDiff.addEventListener('click', () => vscode.postMessage({ type: 'attachContextKind', kind: 'git-diff' }));
  }
  if (btnAttachDiag) {
    btnAttachDiag.addEventListener('click', () => vscode.postMessage({ type: 'attachContextKind', kind: 'diagnostic' }));
  }
  if (btnCancelChat) {
    btnCancelChat.addEventListener('click', () => vscode.postMessage({ type: 'cancelChatGeneration' }));
  }

  if (btnSendMessage && composerTextarea) {
    btnSendMessage.addEventListener('click', submitUserPrompt);
    composerTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitUserPrompt();
      }
    });
    composerTextarea.addEventListener('input', () => {
      composerTextarea.style.height = 'auto';
      composerTextarea.style.height = Math.min(120, Math.max(38, composerTextarea.scrollHeight)) + 'px';
    });
  }

  promptChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const prompt = chip.getAttribute('data-prompt');
      if (prompt && composerTextarea) {
        composerTextarea.value = prompt;
        composerTextarea.focus();
        submitUserPrompt();
      }
    });
  });

  function submitUserPrompt() {
    if (!composerTextarea) return;
    const text = composerTextarea.value.trim();
    if (!text) return;
    appendChatMessage('user', text);
    composerTextarea.value = '';
    composerTextarea.style.height = '38px';
    vscode.postMessage({ type: 'sendChatMessage', text });
  }

  function appendChatMessage(sender, text, codeBlocks, msgId) {
    if (!chatStream) return;
    const placeholder = chatStream.querySelector('.chat-welcome');
    if (placeholder) placeholder.remove();

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${sender}`;
    if (msgId) bubble.id = msgId;

    const header = document.createElement('div');
    header.className = 'bubble-header';
    header.innerHTML = `
      <span>${sender === 'user' ? 'You' : 'Revion Assistant'}</span>
      <span>${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
    `;
    bubble.appendChild(header);

    const body = document.createElement('div');
    body.className = 'bubble-text';
    body.innerHTML = renderMarkdownWithCopy(text);
    wireCopyButtons(body);
    bubble.appendChild(body);

    if (codeBlocks && codeBlocks.length > 0) {
      codeBlocks.forEach((cb) => {
        const block = document.createElement('div');
        block.className = 'chat-code-block';
        const codeStr = cb.code || cb;
        block.innerHTML = `<button class="code-copy-btn">Copy</button><code>${escapeHtml(codeStr)}</code>`;
        block.querySelector('.code-copy-btn')?.addEventListener('click', (e) => {
          navigator.clipboard.writeText(codeStr);
          e.target.textContent = 'Copied';
          setTimeout(() => (e.target.textContent = 'Copy'), 1500);
        });
        bubble.appendChild(block);
      });
    }

    chatStream.appendChild(bubble);
    chatStream.scrollTop = chatStream.scrollHeight;
  }

  function updateStreamingChatMessage(messageId, fullText) {
    if (!chatStream) return;
    let el = document.getElementById(messageId);
    if (!el) {
      appendChatMessage('assistant', fullText, [], messageId);
      return;
    }
    const body = el.querySelector('.bubble-text');
    if (body) {
      body.innerHTML = renderMarkdownWithCopy(fullText);
      wireCopyButtons(body);
      chatStream.scrollTop = chatStream.scrollHeight;
    }
  }

  function wireCopyButtons(container) {
    container.querySelectorAll('.inline-copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const codeEl = btn.parentElement?.querySelector('code');
        if (codeEl) {
          navigator.clipboard.writeText(codeEl.textContent || '');
          btn.textContent = 'Copied';
          setTimeout(() => (btn.textContent = 'Copy'), 1500);
        }
      });
    });
  }

  function renderContextPills(attachments) {
    if (!contextPillsBar) return;
    contextPillsBar.innerHTML = '';
    if (!attachments || attachments.length === 0) return;

    attachments.forEach((item) => {
      const pill = document.createElement('span');
      pill.className = 'ctx-pill';
      pill.title = item.detail || item.label;
      pill.innerHTML = `<span>${escapeHtml(item.label)}</span>`;
      if (item.removable) {
        const rm = document.createElement('button');
        rm.className = 'ctx-remove';
        rm.type = 'button';
        rm.textContent = '×';
        rm.title = `Remove ${item.label}`;
        rm.addEventListener('click', () => {
          vscode.postMessage({ type: 'removeChatContext', contextId: item.id });
        });
        pill.appendChild(rm);
      }
      contextPillsBar.appendChild(pill);
    });
  }

  // 7. Findings Filtering, Sorting & Cards
  function setIssueFilter(filterKey) {
    currentState.activeFilter = filterKey;
    filterChips.forEach((c) => {
      c.classList.toggle('active', c.getAttribute('data-filter') === filterKey);
    });
    renderFindings(currentState.currentReview);
  }

  filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      setIssueFilter(chip.getAttribute('data-filter') || 'all');
    });
  });

  function sortFindings(findings) {
    const weights = { critical: 4, warning: 3, info: 2, hint: 1 };
    return [...findings].sort((a, b) => {
      const wDiff = (weights[b.severity] || 0) - (weights[a.severity] || 0);
      if (wDiff !== 0) return wDiff;
      return (a.line || 0) - (b.line || 0);
    });
  }

  function renderFindings(review) {
    const allActive = review && review.findings ? review.findings.filter((f) => !f.ignored) : [];
    const sorted = sortFindings(allActive);

    if (issuesBadge) {
      issuesBadge.textContent = String(sorted.length);
    }

    if (!findingsList) return;
    if (sorted.length === 0) {
      findingsList.innerHTML = `
        <div class="empty-box">
          <div>No active issues detected</div>
          <div style="font-size: 10.5px; margin-top: 4px; opacity: 0.7;">Click <strong>Analyze Code</strong> in Overview to check your code.</div>
        </div>
      `;
      return;
    }

    const fKey = currentState.activeFilter;
    const filtered = sorted.filter((f) => {
      if (fKey === 'all') return true;
      if (fKey === 'critical') return f.severity === 'critical';
      if (fKey === 'warning') return f.severity === 'warning';
      if (fKey === 'suggestion') return f.severity === 'info' || f.severity === 'hint';
      if (fKey === 'security') return f.category === 'security';
      if (fKey === 'performance') return f.category === 'performance';
      return true;
    });

    findingsList.innerHTML = '';
    if (filtered.length === 0) {
      findingsList.innerHTML = `<div class="empty-box">No issues matching filter "${escapeHtml(fKey)}".</div>`;
      return;
    }

    const isBeginner = currentState.uiMode === 'beginner';

    filtered.forEach((finding) => {
      const card = document.createElement('div');
      card.className = `finding-card severity-${finding.severity}`;

      const fileName = finding.filePath ? finding.filePath.split(/[\\/]/).pop() : 'File';
      const sevLabel =
        finding.severity === 'critical'
          ? 'Error'
          : finding.severity === 'warning'
            ? 'Warning'
            : 'Suggestion';
      const sourceBadge =
        !isBeginner && finding.source
          ? ` &bull; ${finding.source.toUpperCase()}${finding.confidence ? ` (${Math.round(finding.confidence * 100)}%)` : ''}`
          : '';
      const displayExplanation =
        isBeginner && finding.plainExplanation ? finding.plainExplanation : finding.explanation;

      card.innerHTML = `
        <div class="finding-header">
          <span class="finding-title">${escapeHtml(finding.title)}</span>
          <span class="severity-pill ${finding.severity}">${sevLabel}</span>
        </div>
        <div class="finding-meta">
          ${escapeHtml(fileName)} : Line ${finding.line}${sourceBadge}
        </div>
        <div class="finding-explanation">${escapeHtml(displayExplanation)}</div>
        ${
          !isBeginner && finding.whyItMatters
            ? `<div class="finding-impact"><strong>Impact:</strong> ${escapeHtml(finding.whyItMatters)}</div>`
            : ''
        }
        <div class="finding-actions">
          <button class="btn btn-secondary btn-sm btn-goto">Go to Line</button>
          <button class="btn btn-secondary btn-sm btn-explain">Explain</button>
          <button class="btn btn-sm btn-preview">Preview Fix</button>
          <button class="btn btn-secondary btn-sm btn-ignore">Ignore</button>
        </div>
      `;

      card.querySelector('.btn-goto')?.addEventListener('click', () => {
        vscode.postMessage({
          type: 'jumpToCode',
          filePath: finding.filePath,
          line: finding.line,
          column: finding.column || 1,
        });
      });
      card.querySelector('.btn-explain')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'explainFinding', findingId: finding.id });
      });
      card.querySelector('.btn-preview')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'previewFix', findingId: finding.id });
      });
      card.querySelector('.btn-ignore')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'ignoreFinding', findingId: finding.id });
      });

      findingsList.appendChild(card);
    });
  }

  function renderVerificationBanner(verification) {
    if (!verifyBannerSlot) return;
    if (!verification) {
      verifyBannerSlot.innerHTML = '';
      return;
    }

    const statusClass =
      verification.status === 'issue-resolved' || verification.status === 'test-passed'
        ? 'status-resolved'
        : verification.status === 'issue-persists' || verification.status === 'test-failed'
          ? 'status-persists'
          : '';

    const labelMap = {
      'fix-applied': 'Fix applied',
      'diagnostics-rechecked': 'Diagnostics rechecked',
      'issue-resolved': 'Issue resolved',
      'issue-persists': 'Issue still detected',
      'test-passed': 'Test passed',
      'test-failed': 'Test failed',
      'verification-unavailable': 'Verification unavailable',
    };

    const banner = document.createElement('div');
    banner.className = `verify-banner ${statusClass}`;
    banner.innerHTML = `
      <div><strong>${labelMap[verification.status] || verification.status}:</strong> ${escapeHtml(verification.summary)}</div>
      ${verification.testOutput ? `<pre class="chat-code-block" style="margin-top:6px;"><code>${escapeHtml(verification.testOutput.slice(0, 500))}</code></pre>` : ''}
      <div class="verify-actions">
        ${currentState.canUndoFix ? '<button class="btn btn-secondary btn-sm btn-undo-fix">Undo Fix</button>' : ''}
        ${verification.canOfferTestRun ? '<button class="btn btn-sm btn-run-tests">Run Project Tests</button>' : ''}
      </div>
    `;

    banner.querySelector('.btn-undo-fix')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'undoFix' });
    });
    banner.querySelector('.btn-run-tests')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'runVerificationTests' });
    });

    verifyBannerSlot.innerHTML = '';
    verifyBannerSlot.appendChild(banner);
  }

  function renderOverview() {
    const review = currentState.currentReview;
    const active = review && review.findings ? review.findings.filter((f) => !f.ignored) : [];
    const sorted = sortFindings(active);

    const errCount = active.filter((f) => f.severity === 'critical').length;
    const warnCount = active.filter((f) => f.severity === 'warning').length;
    const sugCount = active.filter((f) => f.severity === 'info' || f.severity === 'hint').length;

    if (countErrors) countErrors.textContent = String(errCount);
    if (countWarnings) countWarnings.textContent = String(warnCount);
    if (countSuggestions) countSuggestions.textContent = String(sugCount);

    if (overviewStatus) {
      overviewStatus.textContent = currentState.analysisStatus || 'Ready to analyze';
    }

    if (guidedStepBanner) {
      if (sorted.length > 0) {
        guidedStepBanner.innerHTML = `<strong>Next step:</strong> Inspect the top issue below using <strong>Explain</strong> or <strong>Preview Fix</strong> before applying any change.`;
      } else if (review) {
        guidedStepBanner.innerHTML = `<strong>Status:</strong> No issues detected in the latest check. You can still ask the Assistant for deeper improvements.`;
      } else {
        guidedStepBanner.innerHTML = `<strong>Next step:</strong> Open any code file and click <strong>Analyze Code</strong> to find, understand, preview, and safely fix issues.`;
      }
    }

    if (!topFindingSlot) return;
    if (sorted.length === 0) {
      topFindingSlot.innerHTML = '';
      return;
    }

    const top = sorted[0];
    topFindingSlot.innerHTML = `
      <div class="top-finding-card">
        <div class="finding-header">
          <span class="finding-title">Highest Priority: ${escapeHtml(top.title)}</span>
          <span class="severity-pill ${top.severity}">${top.severity === 'critical' ? 'Error' : top.severity === 'warning' ? 'Warning' : 'Suggestion'}</span>
        </div>
        <div class="finding-meta">${escapeHtml((top.filePath || '').split(/[\\/]/).pop() || 'File')} : Line ${top.line}</div>
        <div class="finding-explanation">${escapeHtml(currentState.uiMode === 'beginner' && top.plainExplanation ? top.plainExplanation : top.explanation)}</div>
        <div class="finding-actions">
          <button class="btn btn-secondary btn-sm" id="top-btn-explain">Explain</button>
          <button class="btn btn-sm" id="top-btn-preview">Preview Fix</button>
          <button class="btn btn-secondary btn-sm" id="top-btn-all">View All (${sorted.length})</button>
        </div>
      </div>
    `;

    document.getElementById('top-btn-explain')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'explainFinding', findingId: top.id });
    });
    document.getElementById('top-btn-preview')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'previewFix', findingId: top.id });
    });
    document.getElementById('top-btn-all')?.addEventListener('click', () => {
      switchTab('tab-issues');
    });
  }

  // 8. History Search, Filter, Export & Delete
  if (historySearch) {
    historySearch.addEventListener('input', () => {
      currentState.historyQuery = historySearch.value.toLowerCase().trim();
      renderHistory(currentState.history);
    });
  }
  if (historyFilter) {
    historyFilter.addEventListener('change', () => {
      currentState.historyFilter = historyFilter.value;
      renderHistory(currentState.history);
    });
  }
  if (btnClearHistory) {
    btnClearHistory.addEventListener('click', () => {
      vscode.postMessage({ type: 'clearHistory' });
    });
  }

  function renderHistory(history) {
    if (!historyList) return;
    const query = currentState.historyQuery || '';
    const filter = currentState.historyFilter || 'all';

    const filtered = (history || []).filter((item) => {
      if (filter === 'critical' && item.criticalCount === 0) return false;
      if (filter === 'warning' && item.warningCount === 0) return false;
      if (!query) return true;
      return (
        (item.fileName || '').toLowerCase().includes(query) ||
        (item.filePath || '').toLowerCase().includes(query)
      );
    });

    if (filtered.length === 0) {
      historyList.innerHTML = `<div class="empty-box">No matching review runs found.</div>`;
      return;
    }

    historyList.innerHTML = '';
    filtered.forEach((item) => {
      const el = document.createElement('div');
      el.className = 'history-item';
      const dateStr = new Date(item.timestamp).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      el.innerHTML = `
        <div class="history-header">
          <span>${escapeHtml(item.fileName)}</span>
          <span style="font-size: 10px; color: var(--revion-muted);">${dateStr}</span>
        </div>
        <div class="history-meta">
          ${item.totalIssues} issue(s) &bull; ${item.criticalCount} errors &bull; ${item.warningCount} warnings
        </div>
        <div class="history-item-actions">
          <button class="btn btn-secondary btn-sm btn-hist-open">Open</button>
          <button class="btn btn-secondary btn-sm btn-hist-json">Export JSON</button>
          <button class="btn btn-secondary btn-sm btn-hist-html">Export HTML</button>
          <button class="btn btn-secondary btn-sm btn-hist-del">Delete</button>
        </div>
      `;

      el.querySelector('.btn-hist-open')?.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'loadHistoryRun', recordId: item.id });
        switchTab('tab-issues');
      });
      el.querySelector('.btn-hist-json')?.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'exportHistoryRecord', recordId: item.id, format: 'json' });
      });
      el.querySelector('.btn-hist-html')?.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'exportHistoryRecord', recordId: item.id, format: 'html' });
      });
      el.querySelector('.btn-hist-del')?.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'deleteHistoryRecord', recordId: item.id });
      });

      historyList.appendChild(el);
    });
  }

  // 9. Error / Finding Explanation Card
  function renderErrorExplanation(data) {
    if (!findingsList) return;
    const exp = data.explanation;

    const existing = findingsList.querySelector('.explanation-card');
    if (existing) existing.remove();

    const card = document.createElement('div');
    card.className = 'finding-card severity-info explanation-card';
    card.innerHTML = `
      <div class="finding-header">
        <span class="finding-title">Explanation: ${escapeHtml(data.error)}</span>
        <span class="severity-pill info">Guide</span>
      </div>
      <div class="finding-meta">
        ${data.filePath ? `${escapeHtml(data.filePath.split(/[\\/]/).pop())} ${data.line ? `(Line ${data.line})` : ''}` : 'Active Code Context'}
      </div>
      <div class="finding-explanation"><strong>1. What is wrong:</strong> ${escapeHtml(exp.whatHappened)}</div>
      <div class="finding-explanation"><strong>2. Why it happens:</strong> ${escapeHtml(exp.whyItHappened)}</div>
      <div class="finding-explanation"><strong>3. Impact:</strong> ${escapeHtml(exp.rootCause)}</div>
      <div class="finding-explanation"><strong>4. Recommended solution:</strong> ${escapeHtml(exp.howToFix)}</div>
      ${
        exp.correctedCodeSnippet
          ? `<div class="chat-code-block"><button class="code-copy-btn">Copy</button><code>${escapeHtml(exp.correctedCodeSnippet)}</code></div>`
          : ''
      }
      <div class="finding-actions" style="margin-top: 8px;">
        <button class="btn btn-secondary btn-sm dismiss-btn">Dismiss</button>
      </div>
    `;

    card.querySelector('.code-copy-btn')?.addEventListener('click', (e) => {
      navigator.clipboard.writeText(exp.correctedCodeSnippet);
      e.target.textContent = 'Copied';
      setTimeout(() => (e.target.textContent = 'Copy'), 1500);
    });
    card.querySelector('.dismiss-btn')?.addEventListener('click', () => card.remove());

    findingsList.prepend(card);
    switchTab('tab-issues');
  }

  // 10. Extension Host Message Listener
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg) return;

    switch (msg.type) {
      case 'stateUpdate':
        updateState(msg.data);
        break;
      case 'reviewCompleted':
        currentState.currentReview = msg.data;
        renderFindings(msg.data);
        renderOverview();
        switchTab('tab-issues');
        break;
      case 'chatResponse': {
        const existing = document.getElementById(msg.message.id);
        if (existing) {
          const body = existing.querySelector('.bubble-text');
          if (body) {
            body.innerHTML = renderMarkdownWithCopy(msg.message.text);
            wireCopyButtons(body);
          }
        } else {
          appendChatMessage('assistant', msg.message.text, msg.message.codeBlocks, msg.message.id);
        }
        break;
      }
      case 'chatChunk':
        updateStreamingChatMessage(msg.messageId, msg.fullText);
        break;
      case 'errorExplained':
        renderErrorExplanation(msg.data);
        break;
      case 'verificationUpdated':
        currentState.lastVerification = msg.data;
        renderVerificationBanner(msg.data);
        break;
      case 'reviewError':
        appendChatMessage('assistant', `Error: ${msg.error}`);
        break;
    }
  });

  function updateState(data) {
    Object.assign(currentState, data);

    if (progressBar) {
      progressBar.classList.toggle('active', Boolean(data.isLoading));
      const activeEl = progressBar.querySelector('.progress-bar-active');
      if (activeEl) activeEl.style.display = data.isLoading ? 'block' : 'none';
    }

    if (btnCancelChat) {
      btnCancelChat.style.display = data.isChatStreaming ? 'inline-flex' : 'none';
    }

    if (data.uiMode) {
      applyUiMode(data.uiMode);
    }

    if (modelPillText) {
      modelPillText.textContent = data.activeModel || (data.providerType === 'ollama' ? 'Ollama' : 'gemini-3.8-flash');
    }
    if (assistantProviderStatus) {
      const conn = data.connectionStatus
        ? ` &bull; ${data.connectionStatus.message}`
        : data.isConfigured
          ? ' &bull; Ready'
          : ' &bull; Setup needed';
      assistantProviderStatus.innerHTML = `Model: <strong>${escapeHtml(data.activeModel || 'gemini-3.8-flash')}</strong>${conn}`;
    }
    if (statusDot) {
      statusDot.classList.toggle('disconnected', !data.isConfigured);
    }
    if (onboardingCard) {
      onboardingCard.style.display = data.isConfigured ? 'none' : 'block';
    }

    if (data.activeFile) {
      if (overviewFileName) overviewFileName.textContent = data.activeFile.name;
      if (overviewLangPill) {
        overviewLangPill.textContent = data.activeFile.framework
          ? `${data.activeFile.languageName || 'Code'} (${data.activeFile.framework})`
          : data.activeFile.languageName || 'Code';
      }
      if (overviewLineInfo) overviewLineInfo.textContent = `Ln ${data.activeFile.line}`;
      if (contextChip && contextFileName) {
        contextChip.style.display = 'flex';
        contextFileName.textContent = `${data.activeFile.name} : Ln ${data.activeFile.line}`;
      }
    } else {
      if (overviewFileName) overviewFileName.textContent = 'No file open';
      if (overviewLangPill) overviewLangPill.textContent = 'Plain Text';
      if (contextChip) contextChip.style.display = 'none';
    }

    if (toggleErrorLens && typeof data.errorLensEnabled === 'boolean') toggleErrorLens.checked = data.errorLensEnabled;
    if (toggleComplexityLens && typeof data.complexityLensEnabled === 'boolean') toggleComplexityLens.checked = data.complexityLensEnabled;
    if (toggleLinter && typeof data.linterEnabled === 'boolean') toggleLinter.checked = data.linterEnabled;
    if (toggleFormatter && typeof data.formatterEnabled === 'boolean') toggleFormatter.checked = data.formatterEnabled;

    renderContextPills(data.chatContextAttachments || []);
    renderVerificationBanner(data.lastVerification || null);
    renderFindings(data.currentReview || null);
    renderOverview();

    if (data.history) {
      renderHistory(data.history);
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function renderMarkdownWithCopy(text) {
    if (!text) return '';
    // Split fenced code blocks ```lang\n...\n``` cleanly
    const parts = text.split(/(```[\s\S]*?```)/g);
    return parts
      .map((part) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\r?\n/, '');
          return `<div class="chat-code-block"><button class="code-copy-btn inline-copy-btn" type="button">Copy</button><code>${escapeHtml(inner)}</code></div>`;
        }
        let html = escapeHtml(part);
        html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/`([^`]+)`/g, '<code style="color: var(--revion-info); background: rgba(128,128,128,0.1); padding: 1px 4px; border-radius: 3px;">$1</code>');
        html = html.replace(/\n/g, '<br>');
        return html;
      })
      .join('');
  }

  vscode.postMessage({ type: 'requestInitialState' });
})();
