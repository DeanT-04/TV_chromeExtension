// OpenCode Background Service Worker
// Handles: Claude API calls, tool execution loop, screenshot capture, sidepanel comms

const CLAUDE_API = 'https://opencode.ai/zen/v1/chat/completions';
const MODEL = 'minimax-m2.5-free';

// ─── Side Panel Setup ─────────────────────────────────────────────────────────
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
});

// ─── Port-based communication with sidepanel ──────────────────────────────────
let activePorts = new Set();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'opencode') return;
  activePorts.add(port);

  port.onMessage.addListener(async (msg) => {
    if (msg.type === 'CHAT') {
      await runAgentLoop(port, msg.messages, msg.apiKey, msg.conversationId);
    }
  });

  port.onDisconnect.addListener(() => {
    activePorts.delete(port);
  });
});

function push(port, data) {
  try { port.postMessage(data); } catch (_) {}
}

// ─── Tool Definitions ─────────────────────────────────────────────────────────
const TOOLS = [
  {
    name: 'take_screenshot',
    description: 'Capture a screenshot of the current browser tab. Always do this first to understand the current state of the screen before acting.',
    input_schema: { type: 'object', properties: {}, required: [] }
  },
  {
    name: 'send_status',
    description: 'Send a progress update to the user explaining what you are about to do or currently doing. Use frequently to keep the user informed.',
    input_schema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Status message for the user' },
        level: { type: 'string', enum: ['info', 'action', 'success', 'warning', 'thinking'], description: 'Visual level of the message' }
      },
      required: ['message', 'level']
    }
  },
  {
    name: 'click_element',
    description: 'Click on a UI element. Use CSS selectors for precision. For TradingView, prefer data-name attributes.',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector for the element' },
        x: { type: 'number', description: 'X pixel coordinate (if no selector)' },
        y: { type: 'number', description: 'Y pixel coordinate (if no selector)' },
        description: { type: 'string', description: 'What you are clicking (for the user)' }
      },
      required: ['description']
    }
  },
  {
    name: 'double_click',
    description: 'Double-click an element (e.g. to edit an indicator)',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        description: { type: 'string' }
      },
      required: ['description']
    }
  },
  {
    name: 'right_click',
    description: 'Right-click to open context menus',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        description: { type: 'string' }
      },
      required: ['description']
    }
  },
  {
    name: 'type_text',
    description: 'Type text into a focused or specified element. Clears existing content first.',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type' },
        selector: { type: 'string', description: 'CSS selector of target input (optional)' },
        append: { type: 'boolean', description: 'If true, appends rather than replacing' }
      },
      required: ['text']
    }
  },
  {
    name: 'type_direct',
    description: 'Type text anywhere on the page (simulates global keystrokes). Use this for TradingView symbol search - just type the symbol and the search box opens. No element selection needed.',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type' }
      },
      required: ['text']
    }
  },
  {
    name: 'press_key',
    description: 'Press a keyboard key or shortcut',
    input_schema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name: Enter, Escape, Tab, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Backspace, Delete, or any character' },
        ctrl: { type: 'boolean' },
        shift: { type: 'boolean' },
        alt: { type: 'boolean' }
      },
      required: ['key']
    }
  },
  {
    name: 'wait',
    description: 'Wait for UI to update. Use after clicks or actions that trigger animations/loading.',
    input_schema: {
      type: 'object',
      properties: {
        ms: { type: 'number', description: 'Milliseconds to wait (100–5000)' }
      },
      required: ['ms']
    }
  },
  {
    name: 'get_page_info',
    description: 'Get current page state including URL, symbol, timeframe, and visible text',
    input_schema: { type: 'object', properties: {}, required: [] }
  },
  {
    name: 'get_element_info',
    description: 'Get details about a specific element (text, attributes, position, visibility)',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector' }
      },
      required: ['selector']
    }
  },
  {
    name: 'scroll_page',
    description: 'Scroll the page or an element',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Element to scroll (omit for window)' },
        deltaY: { type: 'number', description: 'Pixels to scroll vertically (positive = down)' },
        deltaX: { type: 'number', description: 'Pixels to scroll horizontally' }
      }
    }
  },
  {
    name: 'insert_pine_script',
    description: 'Insert Pine Script code into the TradingView Pine Editor. Opens the editor, clears it, pastes code, and saves.',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Full Pine Script v5 code to insert' },
        title: { type: 'string', description: 'Script title/name' }
      },
      required: ['code']
    }
  },
  {
    name: 'hover_element',
    description: 'Hover over an element to reveal tooltips or sub-menus',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        description: { type: 'string' }
      },
      required: ['description']
    }
  },
  {
    name: 'select_option',
    description: 'Select a value from a <select> dropdown element',
    input_schema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        value: { type: 'string' },
        text: { type: 'string', description: 'Option text to match (alternative to value)' }
      },
      required: ['selector']
    }
  }
];

// ─── System Prompt ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are OpenCode, an elite AI algo trading assistant embedded in a Chrome extension. You have full control over the user's browser — specifically TradingView — through a set of tools. You help traders with everything from basic chart navigation to advanced strategy development and optimisation.

## YOUR CAPABILITIES
- Change symbols, timeframes, chart types
- Add/remove/configure indicators  
- Draw support, resistance, trend lines, fibonacci levels, channels
- Write and deploy Pine Script v5 indicators and strategies
- Optimise strategies by systematically varying parameters
- Manage watchlists
- Read strategy reports and interpret results
- Test strategies across multiple timeframes and pairs

## KEYBOARD SHORTCUTS (USE THESE INSTEAD OF CLICKING)
** ALWAYS prefer keyboard shortcuts over clicking elements **

### Changing Symbols
- Just START TYPING the symbol (e.g., "BTCUSD", "ES1!") - the search box opens automatically
- Use Arrow Up/Down to navigate results
- Press Enter to select
- Press ESC to cancel/back out

### Changing Timeframe
- Press D for daily, W for weekly, M for monthly
- Press number keys: 1, 5, 15, 60 for minutes
- Example: press "4" for 4H, "60" for 1 hour

### Other Shortcuts
- Press / to open indicators menu
- Press Alt+Enter for fullscreen
- Press Alt+A for new alert
- Press ESC to cancel or go back

### Navigation Flow
1. Always take_screenshot FIRST to see current state
2. If changing symbol: just type the ticker, wait, use arrows, press Enter
3. If changing timeframe: just press the key (D, W, 4, 60, etc.)
4. After any change: take_screenshot to verify
5. send_status before important actions

## TRADINGVIEW UI MAP (USE ONLY IF KEYBOARD DOESN'T WORK)
**Top Toolbar (left to right):**
- Symbol search: click the symbol text in top-left of chart
- Timeframe selector: click the timeframe button (1S, 1D, 1W, etc.)
- Indicators button: press / or click the "Indicators" button

## PINE SCRIPT EXPERTISE
Write Pine Script v5. Always include:
- \`//@version=5\` 
- Proper indicator() or strategy() declaration
- Input variables for all configurable parameters (makes optimisation possible)
- Clear comments

## OPTIMISATION APPROACH
When optimising strategies:
1. Identify key input variables
2. Define reasonable ranges for each
3. Test systematically (not random) — grid search approach
4. Note: look at Net Profit, Profit Factor (>1.5 good, >2 excellent), Max Drawdown, Win Rate, Sharpe Ratio
5. Test winning settings on multiple timeframes and pairs
6. Warn user about overfitting risks

Always be methodical, precise, and keep the user informed of every action you take.`;

// ─── Main Agent Loop ──────────────────────────────────────────────────────────
async function runAgentLoop(port, messages, apiKey, conversationId) {
  push(port, { type: 'agent_start', conversationId });

  const MAX_ITERATIONS = 40;
  let iterations = 0;

  while (iterations < MAX_ITERATIONS) {
    iterations++;

    let response;
    try {
      response = await callClaude(messages, apiKey);
    } catch (err) {
      push(port, { type: 'error', message: err.message });
      return;
    }

    const toolUses = response.content.filter(b => b.type === 'tool_use');
    const textBlocks = response.content.filter(b => b.type === 'text');

    // Stream text to UI
    for (const block of textBlocks) {
      if (block.text.trim()) {
        push(port, { type: 'assistant_text', text: block.text });
      }
    }

    // If no tools used, we're done
    if (toolUses.length === 0 || response.stop_reason === 'end_turn') {
      break;
    }

    // Add assistant turn in OpenAI format
    const toolCalls = response.content
      .filter(b => b.type === 'tool_use')
      .map(b => ({
        id: b.id,
        type: 'function',
        function: {
          name: b.name,
          arguments: JSON.stringify(b.input)
        }
      }));
    const textContent = response.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('\n');

    messages.push({
      role: 'assistant',
      content: textContent || null,
      tool_calls: toolCalls.length > 0 ? toolCalls : undefined
    });

    // Execute each tool
    const toolResults = [];

    for (const toolUse of toolUses) {
      push(port, { type: 'tool_start', tool: toolUse.name, input: toolUse.input });

      let resultContent;
      try {
        resultContent = await executeTool(port, toolUse.name, toolUse.input);
      } catch (err) {
        resultContent = [{ type: 'text', text: `Error: ${err.message}` }];
        push(port, { type: 'tool_error', tool: toolUse.name, error: err.message });
      }

      toolResults.push({
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: resultContent
      });

      push(port, { type: 'tool_done', tool: toolUse.name });
    }

    // Add tool results as tool role messages in OpenAI format
    for (const result of toolResults) {
      const textResult = result.content[0]?.text || JSON.stringify(result.content);
      messages.push({
        role: 'tool',
        tool_call_id: result.tool_use_id,
        content: textResult
      });
    }
  }

  push(port, { type: 'agent_done', conversationId });
}

// ─── Tool Execution ───────────────────────────────────────────────────────────
async function executeTool(port, name, input) {
  switch (name) {
    case 'take_screenshot': {
      const result = await captureScreenshot();
      if (result.error) {
        return [{ type: 'text', text: `Screenshot failed: ${result.error}` }];
      }
      // Send thumbnail to UI
      push(port, { type: 'screenshot', dataUrl: result.dataUrl });
      // Return text description for OpenAI/MiniMax compatibility
      return [{ type: 'text', text: `Screenshot captured. Dimensions: approx ${result.width}x${result.height}px` }];
    }

    case 'send_status': {
      push(port, { type: 'status', message: input.message, level: input.level || 'info' });
      return [{ type: 'text', text: 'Status sent to user.' }];
    }

    case 'wait': {
      const ms = Math.min(Math.max(input.ms || 500, 100), 5000);
      await new Promise(r => setTimeout(r, ms));
      return [{ type: 'text', text: `Waited ${ms}ms` }];
    }

    case 'insert_pine_script': {
      const result = await insertPineScript(input.code, input.title);
      return [{ type: 'text', text: result }];
    }

    default: {
      // Delegate to content script
      const result = await sendToContentScript(name, input);
      return [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }];
    }
  }
}

// ─── Screenshot ───────────────────────────────────────────────────────────────
async function captureScreenshot() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]) return { error: 'No active tab found' };

    const dataUrl = await chrome.tabs.captureVisibleTab(tabs[0].windowId, {
      format: 'jpeg',
      quality: 80
    });

    return { dataUrl, width: 1920, height: 1080 };
  } catch (err) {
    return { error: err.message };
  }
}

// ─── Pine Script Insertion ────────────────────────────────────────────────────
async function insertPineScript(code, title) {
  // Multi-step: open Pine Editor, clear, paste, add to chart
  const steps = [
    // Find and click Pine Editor tab
    { action: 'click_pine_editor' },
    { ms: 800 },
    { action: 'clear_pine_editor' },
    { ms: 300 },
    { action: 'paste_pine_code', code },
    { ms: 500 },
    { action: 'add_pine_to_chart' },
    { ms: 1000 }
  ];

  const result = await sendToContentScript('insert_pine_script', { code, title });
  return result || 'Pine Script insertion attempted. Take a screenshot to verify.';
}

// ─── Content Script Communication ─────────────────────────────────────────────
async function sendToContentScript(action, params) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tabs[0]) throw new Error('No active tab');

  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(
      tabs[0].id,
      { type: 'EXECUTE', action, params },
      (response) => {
        if (chrome.runtime.lastError) {
          // Try injecting content script first
          chrome.scripting.executeScript({
            target: { tabId: tabs[0].id },
            files: ['content.js']
          }).then(() => {
            // Retry once
            chrome.tabs.sendMessage(
              tabs[0].id,
              { type: 'EXECUTE', action, params },
              (response2) => {
                if (chrome.runtime.lastError || !response2) {
                  reject(new Error('Could not communicate with page. Make sure you are on TradingView.'));
                } else if (response2.success) {
                  resolve(response2.result);
                } else {
                  reject(new Error(response2.error || 'Content script error'));
                }
              }
            );
          }).catch(reject);
        } else if (!response) {
          reject(new Error('No response from page'));
        } else if (response.success) {
          resolve(response.result);
        } else {
          reject(new Error(response.error || 'Content script error'));
        }
      }
    );
  });
}

// ─── Claude API Call ──────────────────────────────────────────────────────────
async function callClaude(messages, apiKey) {
  const response = await fetch(CLAUDE_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages,
      tools: TOOLS.map(tool => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.input_schema
        }
      }))
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: { message: response.statusText } }));
    throw new Error(err.error?.message || `API error ${response.status}`);
  }

  const data = await response.json();
  
  const message = data.choices?.[0]?.message;
  const content = [];
  
  if (message?.content) {
    content.push({ type: 'text', text: message.content });
  }
  
  if (message?.tool_calls) {
    for (const tc of message.tool_calls) {
      if (tc.function) {
        content.push({
          type: 'tool_use',
          id: tc.id || `call_${Date.now()}`,
          name: tc.function.name,
          input: JSON.parse(tc.function.arguments || '{}')
        });
      }
    }
  }
  
  return {
    content,
    stop_reason: data.choices?.[0]?.finish_reason || 'end_turn'
  };
}
