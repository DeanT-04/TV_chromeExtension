// OpenCode Sidepanel — Chat UI & Background Communication

(function () {
  'use strict';

  // ─── State ──────────────────────────────────────────────────────────────────
  let port = null;
  let conversationHistory = [];
  let isRunning = false;
  let conversationId = 0;

  const STATUS_ICONS = {
    info: '◉', action: '⬡', success: '✓', warning: '⚠', thinking: '◈'
  };

  const TOOL_LABELS = {
    take_screenshot:  '📷 Screenshot',
    send_status:      '💬 Status',
    click_element:    '🖱 Click',
    double_click:     '🖱 Double-click',
    right_click:      '🖱 Right-click',
    type_text:        '⌨ Type',
    press_key:        '⌨ Key press',
    wait:             '⏱ Wait',
    get_page_info:    '📊 Page info',
    get_element_info: '🔍 Inspect',
    scroll_page:      '↕ Scroll',
    insert_pine_script: '✏️ Pine Script',
    hover_element:    '🖱 Hover',
    select_option:    '☰ Select'
  };

  // ─── Elements ────────────────────────────────────────────────────────────────
  const chatArea    = document.getElementById('chatArea');
  const msgInput    = document.getElementById('msgInput');
  const sendBtn     = document.getElementById('sendBtn');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsPanel = document.getElementById('settingsPanel');
  const clearBtn    = document.getElementById('clearBtn');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const saveApiBtn  = document.getElementById('saveApiKey');
  const statusDot   = document.getElementById('statusDot');
  const stopBtn     = document.getElementById('stopBtn');

  // ─── Initialisation ──────────────────────────────────────────────────────────
  async function init() {
    // Load saved API key
    const { apiKey } = await chrome.storage.local.get('apiKey');
    if (apiKey) {
      apiKeyInput.value = apiKey;
      updateSendButton();
    }

    // Load saved conversation
    const { savedHistory } = await chrome.storage.local.get('savedHistory');
    if (savedHistory && savedHistory.length > 0) {
      // Don't restore old conversations — just clear welcome screen
    }

    connectPort();
    bindEvents();
  }

  // ─── Port Connection ─────────────────────────────────────────────────────────
  function connectPort() {
    try {
      port = chrome.runtime.connect({ name: 'opencode' });

      port.onMessage.addListener(handlePortMessage);

      port.onDisconnect.addListener(() => {
        port = null;
        setTimeout(connectPort, 1000);
        if (isRunning) {
          setRunning(false);
          appendError('Connection lost. Please try again.');
        }
      });
    } catch (err) {
      setTimeout(connectPort, 2000);
    }
  }

  // ─── Port Message Handler ────────────────────────────────────────────────────
  function handlePortMessage(msg) {
    switch (msg.type) {

      case 'agent_start':
        removeThinking();
        appendThinking();
        break;

      case 'assistant_text':
        removeThinking();
        appendAssistantText(msg.text);
        removeThinking();
        break;

      case 'tool_start':
        removeThinking();
        appendToolCard(msg.tool, msg.input, 'running');
        break;

      case 'tool_done':
        updateLastToolCard(msg.tool, 'done');
        break;

      case 'tool_error':
        updateLastToolCard(msg.tool, 'error', msg.error);
        break;

      case 'screenshot':
        removeThinking();
        appendScreenshot(msg.dataUrl);
        appendThinking(); // Will continue
        break;

      case 'status':
        appendStatus(msg.message, msg.level);
        break;

      case 'error':
        removeThinking();
        setRunning(false);
        appendError(msg.message);
        break;

      case 'agent_done':
        removeThinking();
        setRunning(false);
        break;
    }

    scrollToBottom();
  }

  // ─── Send Message ─────────────────────────────────────────────────────────────
  async function sendMessage(text) {
    text = text.trim();
    if (!text || isRunning) return;

    const apiKey = apiKeyInput.value.trim();
    if (!apiKey) {
      settingsPanel.classList.add('open');
      settingsBtn.style.color = 'var(--red)';
      appendError('Please enter your Anthropic API key in Settings ⚙');
      return;
    }

    // Hide welcome screen
    const welcome = chatArea.querySelector('.welcome');
    if (welcome) welcome.remove();

    // Add user message to UI
    appendUserMessage(text);
    msgInput.value = '';
    msgInput.style.height = 'auto';
    updateSendButton();

    // Add to conversation history
    conversationHistory.push({ role: 'user', content: text });

    setRunning(true);
    conversationId++;

    // Send to background
    if (!port) connectPort();
    try {
      port.postMessage({
        type: 'CHAT',
        messages: conversationHistory,
        apiKey,
        conversationId
      });
    } catch (err) {
      setRunning(false);
      appendError('Failed to connect to background. Reload the extension.');
    }
  }

  // ─── UI Helpers ──────────────────────────────────────────────────────────────
  function appendUserMessage(text) {
    const div = document.createElement('div');
    div.className = 'msg user';
    div.innerHTML = `
      <div class="bubble">${escHtml(text)}</div>
      <div class="msg-meta">${timeStr()}</div>
    `;
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function appendAssistantText(text) {
    // Check if last element is an assistant bubble to extend it
    const last = chatArea.lastElementChild;
    if (last?.classList.contains('msg') && last.classList.contains('assistant') && last.dataset.streaming === 'true') {
      const bubble = last.querySelector('.bubble');
      bubble.innerHTML = renderMarkdown(bubble.dataset.raw + text);
      bubble.dataset.raw = (bubble.dataset.raw || '') + text;
      scrollToBottom();
      return;
    }

    const div = document.createElement('div');
    div.className = 'msg assistant';
    div.dataset.streaming = 'true';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.dataset.raw = text;
    bubble.innerHTML = renderMarkdown(text);
    div.appendChild(bubble);
    chatArea.appendChild(div);

    // Add to history on completion (we'll finalize on agent_done)
    scrollToBottom();
  }

  function finalizeAssistantMessage() {
    const msgs = chatArea.querySelectorAll('.msg.assistant[data-streaming="true"]');
    let fullText = '';
    msgs.forEach(div => {
      div.removeAttribute('data-streaming');
      fullText += div.querySelector('.bubble')?.dataset?.raw || '';
    });
    if (fullText) {
      conversationHistory.push({ role: 'assistant', content: fullText });
    }
  }

  function appendToolCard(toolName, input, state) {
    const label = TOOL_LABELS[toolName] || `⚡ ${toolName}`;
    let detail = '';

    if (toolName === 'click_element' && input.description) detail = input.description;
    else if (toolName === 'type_text') detail = `"${(input.text || '').slice(0, 40)}"`;
    else if (toolName === 'press_key') detail = input.key;
    else if (toolName === 'wait') detail = `${input.ms}ms`;
    else if (toolName === 'insert_pine_script') detail = input.title || 'Pine Script v5';
    else if (toolName === 'send_status') return; // handled by status bubble

    const div = document.createElement('div');
    div.className = 'msg tool';
    div.dataset.tool = toolName;
    div.innerHTML = `
      <div class="tool-card">
        <div class="tool-icon ${state}"></div>
        <div class="tool-body">
          <div class="tool-name">${label}</div>
          ${detail ? `<div class="tool-detail">${escHtml(detail)}</div>` : ''}
        </div>
      </div>
    `;
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function updateLastToolCard(toolName, state, errMsg) {
    // Find the last tool card for this tool that is "running"
    const cards = chatArea.querySelectorAll(`.msg.tool[data-tool="${toolName}"]`);
    const last = cards[cards.length - 1];
    if (!last) return;

    const icon = last.querySelector('.tool-icon');
    if (icon) {
      icon.className = `tool-icon ${state}`;
    }

    if (errMsg) {
      const body = last.querySelector('.tool-body');
      const errEl = document.createElement('div');
      errEl.className = 'tool-detail';
      errEl.style.color = 'var(--red)';
      errEl.textContent = errMsg.slice(0, 80);
      body.appendChild(errEl);
    }
  }

  function appendStatus(message, level = 'info') {
    const icon = STATUS_ICONS[level] || '◉';
    const div = document.createElement('div');
    div.className = 'msg status';
    div.innerHTML = `
      <div class="status-bubble ${level}">
        <span class="status-icon">${icon}</span>
        <span>${escHtml(message)}</span>
      </div>
    `;
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function appendScreenshot(dataUrl) {
    const div = document.createElement('div');
    div.className = 'msg screenshot';
    div.innerHTML = `
      <div class="screenshot-card" title="Click to view full size">
        <img src="${dataUrl}" alt="Screenshot" />
        <div class="screenshot-label">📷 SCREENSHOT · ${timeStr()}</div>
      </div>
    `;
    div.querySelector('img').addEventListener('click', () => {
      window.open(dataUrl, '_blank');
    });
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function appendThinking() {
    if (chatArea.querySelector('.thinking-indicator')) return;
    const div = document.createElement('div');
    div.className = 'msg assistant thinking-indicator';
    div.innerHTML = `
      <div class="bubble" style="padding: 10px 14px;">
        <div class="thinking-dots">
          <span></span><span></span><span></span>
        </div>
      </div>
    `;
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function removeThinking() {
    const el = chatArea.querySelector('.thinking-indicator');
    if (el) el.remove();
  }

  function appendError(message) {
    const div = document.createElement('div');
    div.className = 'msg';
    div.innerHTML = `
      <div class="error-bubble">
        <span>⚠</span>
        <span>${escHtml(message)}</span>
      </div>
    `;
    chatArea.appendChild(div);
    scrollToBottom();
  }

  function setRunning(running) {
    isRunning = running;
    sendBtn.disabled = running || !msgInput.value.trim() || !apiKeyInput.value.trim();
    msgInput.disabled = running;
    stopBtn.style.display = running ? 'inline' : 'none';
    statusDot.className = 'status-indicator' + (running ? ' active' : '');

    if (!running) {
      finalizeAssistantMessage();
    }
  }

  function updateSendButton() {
    sendBtn.disabled = isRunning || !msgInput.value.trim() || !apiKeyInput.value.trim();
  }

  function scrollToBottom() {
    chatArea.scrollTop = chatArea.scrollHeight;
  }

  function timeStr() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── Basic Markdown Renderer ──────────────────────────────────────────────
  function renderMarkdown(text) {
    if (!text) return '';
    let html = escHtml(text);

    // Code blocks
    html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
      `<pre><code class="lang-${lang}">${code.trim()}</code></pre>`
    );

    // Inline code
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Bold
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    // Italic
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    // Headers
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

    // Bullet lists
    html = html.replace(/^[•\-\*] (.+)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);

    // Numbered lists
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

    // Line breaks (preserve, but collapse 3+ newlines)
    html = html.replace(/\n{3,}/g, '\n\n');
    html = html.replace(/\n\n/g, '</p><p>');
    html = html.replace(/\n/g, '<br>');

    // Wrap in paragraph if no block elements
    if (!html.includes('<h') && !html.includes('<ul') && !html.includes('<pre')) {
      html = `<p>${html}</p>`;
    }

    return html;
  }

  // ─── Event Bindings ──────────────────────────────────────────────────────────
  function bindEvents() {
    // Send button
    sendBtn.addEventListener('click', () => {
      sendMessage(msgInput.value);
    });

    // Enter to send (Shift+Enter for newline)
    msgInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!sendBtn.disabled) sendMessage(msgInput.value);
      }
    });

    // Auto-resize textarea
    msgInput.addEventListener('input', () => {
      msgInput.style.height = 'auto';
      msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
      updateSendButton();
    });

    // Settings toggle
    settingsBtn.addEventListener('click', () => {
      settingsPanel.classList.toggle('open');
    });

    // Save API key
    saveApiBtn.addEventListener('click', async () => {
      const key = apiKeyInput.value.trim();
      if (!key) return;
      await chrome.storage.local.set({ apiKey: key });
      saveApiBtn.textContent = '✓ Saved';
      setTimeout(() => saveApiBtn.textContent = 'Save', 2000);
      updateSendButton();
    });

    // Clear chat
    clearBtn.addEventListener('click', () => {
      conversationHistory = [];
      chatArea.innerHTML = '';
      // Re-add welcome
      const welcome = createWelcome();
      chatArea.appendChild(welcome);
    });

    // Stop button
    stopBtn.addEventListener('click', () => {
      // Disconnect and reconnect port to stop current run
      if (port) { try { port.disconnect(); } catch (_) {} }
      port = null;
      setRunning(false);
      appendStatus('Stopped by user', 'warning');
      setTimeout(connectPort, 500);
    });

    // Example prompts (welcome screen & settings)
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-prompt]');
      if (!el) return;
      const prompt = el.dataset.prompt;
      msgInput.value = prompt;
      msgInput.style.height = 'auto';
      msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
      updateSendButton();
      msgInput.focus();
      // Close settings if open
      settingsPanel.classList.remove('open');
    });

    // Quick action buttons
    document.querySelectorAll('.quick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const prompt = btn.dataset.prompt;
        if (prompt) {
          msgInput.value = prompt;
          updateSendButton();
          settingsPanel.classList.remove('open');
          sendMessage(prompt);
        }
      });
    });
  }

  function createWelcome() {
    const div = document.createElement('div');
    div.className = 'welcome';
    div.innerHTML = `
      <div class="welcome-icon">◈</div>
      <div class="welcome-title">OpenCode</div>
      <div class="welcome-sub">AI Algo Trading Assistant</div>
      <div class="welcome-examples">
        <div class="example-group">
          <div class="example-label">SIMPLE</div>
          <div class="example" data-prompt="Change the symbol to BTCUSDT">"Change to Bitcoin"</div>
          <div class="example" data-prompt="Change the timeframe to 1 hour chart">"Switch to 1H chart"</div>
        </div>
        <div class="example-group">
          <div class="example-label">INTERMEDIATE</div>
          <div class="example" data-prompt="Create a Pine Script indicator that displays the Asian, London, and New York trading sessions with colored background boxes. Add it to the chart.">"Add sessions indicator"</div>
        </div>
        <div class="example-group">
          <div class="example-label">ADVANCED</div>
          <div class="example" data-prompt="Help me optimise the strategy currently on my chart by reviewing the Strategy Tester report and suggesting parameter improvements">"Optimise strategy"</div>
        </div>
      </div>
    `;
    return div;
  }

  // ─── Boot ─────────────────────────────────────────────────────────────────
  init().catch(console.error);

})();
