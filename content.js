// OpenCode Content Script — TradingView DOM Controller
// Injected into TradingView pages to handle all UI interactions

(function () {
  'use strict';

  if (window.__opencodeLoaded) return;
  window.__opencodeLoaded = true;

  console.log('[OpenCode] Content script initialised on', window.location.hostname);

  // ─── Message Listener ───────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type !== 'EXECUTE') return;

    executeAction(message.action, message.params || {})
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));

    return true; // Keep channel open for async
  });

  // ─── Action Router ──────────────────────────────────────────────────────────
  async function executeAction(action, params) {
    switch (action) {
      case 'click_element':       return doClick(params, 'click');
      case 'double_click':        return doClick(params, 'dblclick');
      case 'right_click':         return doClick(params, 'contextmenu');
      case 'hover_element':       return doHover(params);
      case 'type_text':           return doType(params);
      case 'type_direct':        return doTypeDirect(params);
      case 'press_key':           return doPressKey(params);
      case 'get_page_info':       return getPageInfo();
      case 'get_element_info':    return getElementInfo(params.selector);
      case 'scroll_page':         return doScroll(params);
      case 'select_option':       return doSelectOption(params);
      case 'insert_pine_script':  return doInsertPineScript(params);
      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  // ─── Click ──────────────────────────────────────────────────────────────────
  async function doClick(params, eventType = 'click') {
    const el = resolveElement(params);

    // Scroll into view first
    el.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    await sleep(50);

    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const eventOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      button: eventType === 'contextmenu' ? 2 : 0,
      buttons: eventType === 'contextmenu' ? 2 : 1
    };

    el.dispatchEvent(new MouseEvent('mouseover', { ...eventOpts, bubbles: true }));
    el.dispatchEvent(new MouseEvent('mouseenter', eventOpts));
    el.dispatchEvent(new MouseEvent('mousedown', eventOpts));
    el.dispatchEvent(new MouseEvent('mouseup', eventOpts));
    el.dispatchEvent(new MouseEvent(eventType, eventOpts));

    if (eventType === 'dblclick') {
      el.dispatchEvent(new MouseEvent('click', eventOpts));
      el.dispatchEvent(new MouseEvent('dblclick', eventOpts));
    }

    const text = el.textContent?.trim().slice(0, 60) || el.getAttribute('aria-label') || el.tagName;
    return `Clicked: "${text}" (${el.tagName}${el.className ? ' .' + el.className.split(' ')[0] : ''})`;
  }

  // ─── Hover ──────────────────────────────────────────────────────────────────
  async function doHover(params) {
    const el = resolveElement(params);
    const rect = el.getBoundingClientRect();
    const opts = { bubbles: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    el.dispatchEvent(new MouseEvent('mouseover', opts));
    el.dispatchEvent(new MouseEvent('mouseenter', opts));
    return `Hovered over: ${el.tagName}`;
  }

  // ─── Type Text ──────────────────────────────────────────────────────────────
  async function doType(params) {
    const { text, selector, append } = params;
    let el = selector ? document.querySelector(selector) : document.activeElement;

    if (!el || el === document.body) {
      // Try common inputs
      el = document.querySelector('input:focus, textarea:focus, [contenteditable]:focus');
    }
    if (!el) throw new Error(`No focusable element found${selector ? ` for selector: ${selector}` : ''}`);

    el.focus();
    await sleep(100);

    if (!append) {
      // Clear existing content
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        // React-compatible clear
        setNativeValue(el, '');
      } else if (el.contentEditable === 'true') {
        // Select all and delete for contenteditable
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
      }
      await sleep(50);
    }

    // Type character by character for React compatibility
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const currentVal = append ? (el.value || '') : '';
      setNativeValue(el, currentVal + text);
    } else if (el.contentEditable === 'true') {
      document.execCommand('insertText', false, text);
    }

    // Fire keyboard events for each character (TradingView needs these)
    for (const char of text) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: char, code: `Key${char.toUpperCase()}`, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
    }

    return `Typed: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`;
  }

  // ─── Type Direct (Global Keystrokes) ────────────────────────────────────────
  async function doTypeDirect(params) {
    const { text } = params;
    const target = document.body;

    for (const char of text) {
      const code = char.toUpperCase().charCodeAt(0);
      target.dispatchEvent(new KeyboardEvent('keydown', { key: char, code: `Key${char.toUpperCase()}`, bubbles: true }));
      target.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));
      target.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
      await sleep(20);
    }

    return `Typed globally: "${text}"`;
  }

  // ─── Press Key ──────────────────────────────────────────────────────────────
  async function doPressKey(params) {
    const { key, ctrl, shift, alt } = params;
    const target = document.activeElement || document.body;

    const keyNames = {
      'enter': 'Enter', 'escape': 'Escape', 'tab': 'Tab',
      'backspace': 'Backspace', 'delete': 'Delete', 'space': ' ',
      'arrowup': 'ArrowUp', 'arrowdown': 'ArrowDown',
      'arrowleft': 'ArrowLeft', 'arrowright': 'ArrowRight',
      'home': 'Home', 'end': 'End', 'pageup': 'PageUp', 'pagedown': 'PageDown'
    };

    const resolvedKey = keyNames[key.toLowerCase()] || key;

    const opts = {
      key: resolvedKey,
      bubbles: true,
      cancelable: true,
      ctrlKey: !!ctrl,
      shiftKey: !!shift,
      altKey: !!alt,
      metaKey: false
    };

    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    target.dispatchEvent(new KeyboardEvent('keypress', opts));
    target.dispatchEvent(new KeyboardEvent('keyup', opts));

    // Special: Enter on input submits
    if (resolvedKey === 'Enter' && target.tagName === 'INPUT') {
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }

    return `Pressed: ${resolvedKey}${ctrl ? '+Ctrl' : ''}${shift ? '+Shift' : ''}`;
  }

  // ─── Page Info ──────────────────────────────────────────────────────────────
  async function getPageInfo() {
    const info = {
      url: window.location.href,
      title: document.title,
      platform: detectPlatform()
    };

    // TradingView-specific extractions
    if (info.url.includes('tradingview.com')) {
      // Symbol — try multiple selectors
      const symbolSelectors = [
        '[data-name="legend-series-item"] .js-legend-item-text',
        '.chart-container .tv-header__symbol-name',
        '[class*="paneTitle"] [class*="symbol"]',
        '.price-bar [class*="symbol"]'
      ];
      for (const sel of symbolSelectors) {
        const el = document.querySelector(sel);
        if (el?.textContent) { info.symbol = el.textContent.trim(); break; }
      }

      // Timeframe — find active/selected button
      const tfBtn = document.querySelector('[data-name="header-toolbar-intervals"] [class*="active"], [data-name="header-toolbar-intervals"] [class*="selected"]');
      if (tfBtn) info.timeframe = tfBtn.textContent.trim();

      // Indicators on chart — look at legend
      const legends = document.querySelectorAll('[data-name="legend-series-item"]');
      info.indicators = Array.from(legends).map(l => l.textContent.trim().slice(0, 40));

      // Is Pine Editor open?
      info.pineEditorOpen = !!document.querySelector('[class*="pine-editor"], [data-name="pine-editor-container"]');

      // Is Strategy Tester open?
      info.strategyTesterOpen = !!document.querySelector('[class*="strategy-tester"], [data-name="backtesting"]');

      // Visible text snippets for context
      info.toolbarText = document.querySelector('[data-name="header-toolbar"]')?.innerText?.slice(0, 200) || '';
    }

    // Visible links and buttons for navigation clues
    const buttons = Array.from(document.querySelectorAll('button[data-name]')).map(b => b.getAttribute('data-name'));
    info.dataNameButtons = buttons.slice(0, 20);

    return JSON.stringify(info, null, 2);
  }

  // ─── Element Info ────────────────────────────────────────────────────────────
  async function getElementInfo(selector) {
    const el = document.querySelector(selector);
    if (!el) return `No element found for: ${selector}`;

    const rect = el.getBoundingClientRect();
    return JSON.stringify({
      tag: el.tagName,
      text: el.textContent?.trim().slice(0, 200),
      value: el.value || el.getAttribute('value'),
      placeholder: el.placeholder,
      ariaLabel: el.getAttribute('aria-label'),
      dataName: el.getAttribute('data-name'),
      classes: el.className.split(' ').filter(Boolean),
      attributes: getAttrs(el),
      visible: rect.width > 0 && rect.height > 0,
      position: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
      disabled: el.disabled,
      children: el.children.length
    }, null, 2);
  }

  // ─── Scroll ──────────────────────────────────────────────────────────────────
  async function doScroll(params) {
    const { selector, deltaY = 0, deltaX = 0 } = params;
    const target = selector ? document.querySelector(selector) : window;
    if (!target) throw new Error(`Scroll target not found: ${selector}`);

    if (target === window) {
      window.scrollBy(deltaX, deltaY);
    } else {
      target.scrollBy(deltaX, deltaY);
      target.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaX, bubbles: true }));
    }
    return `Scrolled by (${deltaX}, ${deltaY})`;
  }

  // ─── Select Option ───────────────────────────────────────────────────────────
  async function doSelectOption(params) {
    const { selector, value, text } = params;
    const el = document.querySelector(selector);
    if (!el) throw new Error(`Select not found: ${selector}`);

    if (text) {
      const opt = Array.from(el.options).find(o => o.text.includes(text));
      if (opt) el.value = opt.value;
    } else {
      el.value = value;
    }

    setNativeValue(el, el.value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return `Selected option: ${el.value}`;
  }

  // ─── Pine Script Insertion ────────────────────────────────────────────────────
  async function doInsertPineScript(params) {
    const { code, title } = params;
    const log = [];

    // Step 1: Find and click Pine Editor tab at bottom
    const pineTab = findPineEditorTab();
    if (pineTab) {
      pineTab.click();
      log.push('Opened Pine Editor tab');
      await sleep(800);
    } else {
      log.push('Warning: Pine Editor tab not found — trying keyboard shortcut');
      // Try Alt+P or look for the bottom bar
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', altKey: true, bubbles: true }));
      await sleep(800);
    }

    // Step 2: Find the editor (CodeMirror or Monaco)
    const editor = findCodeEditor();
    if (!editor) {
      log.push('Warning: Code editor not found — attempting clipboard paste');
      // Fallback: try to focus any editor area and paste
      const editorArea = document.querySelector('[class*="pine-editor"] [class*="editor"], [class*="codemirror"]');
      if (editorArea) {
        editorArea.focus();
        await sleep(200);
        // Select all
        editorArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
        await sleep(100);
        document.execCommand('insertText', false, code);
        log.push('Inserted code via execCommand');
      }
    } else {
      // CodeMirror / Monaco editor found
      editor.focus();
      await sleep(200);

      // Select all (Ctrl+A)
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
      await sleep(100);

      // Try multiple insertion methods
      const inserted = tryInsertIntoEditor(editor, code);
      log.push(inserted ? 'Code inserted into editor' : 'Tried inserting code');
    }

    await sleep(500);

    // Step 3: Find "Add to chart" or "Save and add to chart" button
    const addBtn = findAddToChartButton();
    if (addBtn) {
      addBtn.click();
      log.push('Clicked "Add to chart"');
      await sleep(1000);
    } else {
      log.push('Warning: "Add to chart" button not found — look for it manually');
    }

    return log.join('\n');
  }

  // ─── Helper: Find Pine Editor Tab ────────────────────────────────────────────
  function findPineEditorTab() {
    const allTabs = document.querySelectorAll('[class*="tab"], [class*="Tab"], [role="tab"]');
    for (const tab of allTabs) {
      const text = tab.textContent.toLowerCase();
      if (text.includes('pine editor') || text.includes('pine script')) return tab;
    }
    // Also try data-name
    return document.querySelector('[data-name="pine-editor-tab"], [data-name="pine-editor"]');
  }

  // ─── Helper: Find Code Editor ─────────────────────────────────────────────
  function findCodeEditor() {
    // CodeMirror
    const cm = document.querySelector('.CodeMirror');
    if (cm) return cm;

    // Monaco
    const monaco = document.querySelector('.monaco-editor .inputarea');
    if (monaco) return monaco;

    // Generic contenteditable
    const ce = document.querySelector('[class*="pine-editor"] [contenteditable="true"]');
    if (ce) return ce;

    return null;
  }

  // ─── Helper: Try Insert into CodeMirror / Monaco ──────────────────────────
  function tryInsertIntoEditor(editor, code) {
    // CodeMirror v5
    if (editor.className.includes('CodeMirror') && editor.CodeMirror) {
      editor.CodeMirror.setValue(code);
      return true;
    }

    // Scan for CodeMirror instance on DOM
    const cmInstance = findCMInstance();
    if (cmInstance) {
      cmInstance.setValue(code);
      return true;
    }

    // Try execCommand (works in some editors)
    editor.focus();
    if (document.execCommand('selectAll', false, null)) {
      document.execCommand('insertText', false, code);
      return true;
    }

    return false;
  }

  function findCMInstance() {
    try {
      const editors = document.querySelectorAll('.CodeMirror');
      for (const el of editors) {
        if (el.CodeMirror) return el.CodeMirror;
      }
    } catch (_) {}
    return null;
  }

  // ─── Helper: Find "Add to chart" button ──────────────────────────────────
  function findAddToChartButton() {
    const btns = document.querySelectorAll('button, [role="button"]');
    for (const btn of btns) {
      const txt = btn.textContent.toLowerCase();
      if (txt.includes('add to chart') || txt.includes('save and add')) return btn;
    }
    // Try data-name
    return document.querySelector('[data-name="pine-editor-save-and-close-script"], [data-name="add-to-chart"]');
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────
  function resolveElement(params) {
    const { selector, x, y } = params;

    if (selector) {
      const el = document.querySelector(selector);
      if (!el) {
        // Try to give a helpful error with similar elements
        const tag = selector.match(/^[a-z]+/i)?.[0];
        const attr = selector.match(/\[([^\]]+)\]/)?.[1];
        throw new Error(`Element not found: "${selector}". Check if the selector is correct.`);
      }
      return el;
    }

    if (x !== undefined && y !== undefined) {
      const el = document.elementFromPoint(x, y);
      if (!el) throw new Error(`No element at coordinates (${x}, ${y})`);
      return el;
    }

    // Fall back to active element
    const active = document.activeElement;
    if (active && active !== document.body) return active;

    throw new Error('No selector, coordinates, or focused element provided');
  }

  function setNativeValue(el, value) {
    try {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype,
        'value'
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (_) {
      el.value = value;
    }
  }

  function detectPlatform() {
    const url = window.location.href;
    if (url.includes('tradingview.com')) return 'TradingView';
    if (url.includes('bloomberg.com')) return 'Bloomberg';
    if (url.includes('finviz.com')) return 'Finviz';
    return 'Unknown';
  }

  function getAttrs(el) {
    const attrs = {};
    for (const attr of el.attributes) {
      if (!['class', 'style'].includes(attr.name)) {
        attrs[attr.name] = attr.value.slice(0, 100);
      }
    }
    return attrs;
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

})();
