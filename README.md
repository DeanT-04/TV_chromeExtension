# OpenCode — AI Algo Trading Assistant

A Chrome extension that gives you a full AI trading co-pilot. Control TradingView entirely through natural language using Claude's tool-use capabilities.

---

## Installation

1. Open Chrome → `chrome://extensions/`
2. Enable **Developer Mode** (top right)
3. Click **Load unpacked**
4. Select the `opencode-extension` folder

---

## Setup

1. Click the OpenCode icon in Chrome toolbar to open the side panel
2. Click ⚙ Settings
3. Enter your **Anthropic API key** (get one at console.anthropic.com)
4. Click **Save**

---

## What You Can Ask

### Simple
- *"Change to Bitcoin"* — switches symbol to BTCUSDT
- *"Switch to the 4H chart"*
- *"Add NVDA to my watchlist"*

### Intermediate
- *"Draw support and resistance lines on the 5 min Tesla chart"*
- *"Create a sessions indicator for Asia, London, New York and add it to the chart"*
- *"Add a 200 EMA to the chart"*

### Advanced
- *"Build me a complete EMA crossover strategy with RSI filter, add it to the chart"*
- *"Optimise the strategy on my chart — test all parameter combinations, check robustness across multiple timeframes and pairs"*
- *"Convert this indicator into a full strategy: [paste Pine Script]"*

---

## How It Works

1. You type a request in the chat panel
2. Claude analyses your request and plans a sequence of actions
3. Claude takes a screenshot to see the current state of TradingView
4. Claude executes actions: clicking, typing, writing Pine Script, etc.
5. Claude verifies results and reports back

### Agentic Loop
For complex tasks, Claude runs an autonomous loop:
- Takes screenshots to observe the current state
- Plans and executes actions
- Checks results
- Adapts and continues until the task is complete

---

## Strategy Optimisation Workflow

When you ask to optimise a strategy, Claude will:
1. Read the current Strategy Tester report
2. Identify key input parameters
3. Systematically test different value combinations
4. Track Net Profit, Profit Factor, Max Drawdown, Win Rate
5. Test winning settings on multiple timeframes/pairs
6. Warn you about overfitting
7. Present a final recommendation

---

## Supported Platforms
- **TradingView** (full support)
- Other trading platforms (basic DOM control)

---

## Privacy
Your API key is stored locally in Chrome's storage — never sent anywhere except directly to Anthropic's API.

