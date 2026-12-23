// Shared Gemini function-calling declarations for Quant (single source of truth
// imported by both the Express server route and the client action dispatcher).

export const QUANT_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'select_symbol',
    description: 'Switch the active chart market to another symbol (accepts exact symbol like R_75, frxEURUSD, cryBTCUSD or a market name like Volatility 75 or Gold).',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Symbol code or market name to load on the chart.' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'select_timeframe',
    description: 'Change the active chart timeframe.',
    parameters: {
      type: 'object',
      properties: {
        timeframe: {
          type: 'string',
          enum: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'],
          description: 'Target timeframe ID.',
        },
      },
      required: ['timeframe'],
    },
  },
  {
    type: 'function',
    name: 'set_chart_type',
    description: 'Switch the chart series rendering style.',
    parameters: {
      type: 'object',
      properties: {
        chartType: {
          type: 'string',
          enum: ['candle_solid', 'candle_stroke', 'ohlc', 'area', 'heikin'],
          description: 'Chart type ID.',
        },
      },
      required: ['chartType'],
    },
  },
  {
    type: 'function',
    name: 'set_layout',
    description: 'Switch between single chart view and multi-timeframe grid layout.',
    parameters: {
      type: 'object',
      properties: {
        layout: { type: 'string', enum: ['single', 'grid'] },
      },
      required: ['layout'],
    },
  },
  {
    type: 'function',
    name: 'set_theme',
    description: 'Switch the workspace theme between light and dark mode.',
    parameters: {
      type: 'object',
      properties: {
        theme: { type: 'string', enum: ['light', 'dark'] },
      },
      required: ['theme'],
    },
  },
  {
    type: 'function',
    name: 'set_bottom_panel',
    description: 'Open or close the bottom workspace panel and optionally switch its tab.',
    parameters: {
      type: 'object',
      properties: {
        open: { type: 'boolean', description: 'Whether the bottom panel should be open.' },
        tab: {
          type: 'string',
          enum: ['indicators', 'mtf', 'ai', 'alerts', 'data'],
          description: 'Tab to display.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'open_panel',
    description: 'Open a workspace modal/dialog (or pass none to close).',
    parameters: {
      type: 'object',
      properties: {
        panel: {
          type: 'string',
          enum: ['indicators', 'symbols', 'ai', 'broker', 'pine', 'pro', 'analysis', 'settings', 'none'],
          description: 'Panel to open.',
        },
      },
      required: ['panel'],
    },
  },
  {
    type: 'function',
    name: 'add_indicator',
    description: 'Add a technical indicator to the chart (e.g. EMA, MA, SMA, HMA, SUPERTREND, BOLL, KELTNER, DONCHIAN, VWAP, ICHIMOKU, RSI, MACD, KDJ, STOCHRSI, CCI, WR, ADX, AROON, ATR, VOL, OBV, CMF, MFI, AO).',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Indicator ID from the catalog.' },
      },
      required: ['id'],
    },
  },
  {
    type: 'function',
    name: 'remove_indicator',
    description: 'Remove an active indicator from the chart by its ID (e.g. RSI, EMA, BOLL).',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Indicator ID to remove.' },
      },
      required: ['id'],
    },
  },
  {
    type: 'function',
    name: 'reset_indicators',
    description: 'Reset chart indicators back to defaults (EMA, VOL, RSI).',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'run_ai_drawing',
    description: 'Run a deterministic chart overlay drawing tool.',
    parameters: {
      type: 'object',
      properties: {
        tool: {
          type: 'string',
          enum: ['trendline', 'channel', 'sr', 'fib', 'regression', 'patterns', 'liquidity'],
          description: 'AI drawing overlay to add to the chart.',
        },
      },
      required: ['tool'],
    },
  },
  {
    type: 'function',
    name: 'clear_drawings',
    description: 'Clear all drawings on the active chart symbol/timeframe.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'undo_drawing',
    description: 'Undo the most recent drawing added to the active chart.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'add_alert',
    description: 'Create and arm a price alert on the active symbol.',
    parameters: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['above', 'below'] },
        price: { type: 'number', description: 'Trigger price level.' },
        note: { type: 'string', description: 'Optional alert note.' },
      },
      required: ['side', 'price'],
    },
  },
  {
    type: 'function',
    name: 'clear_alerts',
    description: 'Remove all armed price alerts.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'quote_touch',
    description: 'Request a live Deriv payout quote for a Touch / No Touch contract without placing a trade.',
    parameters: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['touch', 'no_touch'] },
        direction: { type: 'string', enum: ['above', 'below'] },
        barrierPct: { type: 'number', description: 'Percentage offset from spot (e.g. 0.25 for 0.25%).' },
        duration: { type: 'integer', description: 'Expiry duration value.' },
        unit: { type: 'string', enum: ['s', 'm', 'h', 'd'] },
        stake: { type: 'number', description: 'Stake amount in account currency.' },
        symbol: { type: 'string', description: 'Optional symbol (defaults to active chart symbol).' },
      },
      required: ['side', 'direction', 'barrierPct', 'duration', 'unit'],
    },
  },
  {
    type: 'function',
    name: 'place_touch_trade',
    description: 'Place a Touch / No Touch order via the connected Deriv broker. Requires authenticated broker. On real accounts, refuses unless allowReal is explicitly enabled in Quant Watch settings or confirmReal is true after explicit user instruction.',
    parameters: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['touch', 'no_touch'] },
        direction: { type: 'string', enum: ['above', 'below'] },
        barrierPct: { type: 'number', description: 'Barrier offset percent from spot (e.g. 0.25).' },
        duration: { type: 'integer', description: 'Expiry duration value.' },
        unit: { type: 'string', enum: ['s', 'm', 'h', 'd'] },
        stake: { type: 'number', description: 'Stake amount in account currency (default uses configured stake).' },
        symbol: { type: 'string', description: 'Optional symbol (defaults to active chart symbol).' },
        reason: { type: 'string', description: 'Short rationale for the trade log.' },
        confirmReal: { type: 'boolean', description: 'Set true only when the user explicitly confirmed a real-money trade.' },
      },
      required: ['side', 'direction', 'barrierPct', 'duration', 'unit'],
    },
  },
  {
    type: 'function',
    name: 'trigger_pro_scan',
    description: 'Start an all-market APEX Pro scan across open markets.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'arm_pro_autotrader',
    description: 'Arm or disarm the APEX Pro autotrader with optional configuration.',
    parameters: {
      type: 'object',
      properties: {
        armed: { type: 'boolean' },
        stake: { type: 'number' },
        minConfidence: { type: 'number' },
        minEdge: { type: 'number', description: 'Minimum expected value as decimal (e.g. 0.04 for 4%).' },
        mode: { type: 'string', enum: ['auto', 'touch', 'no_touch'] },
        maxTrades: { type: 'integer' },
        maxSessionLoss: { type: 'number' },
      },
      required: ['armed'],
    },
  },
  {
    type: 'function',
    name: 'arm_pine_automation',
    description: 'Arm or disarm Pine script automation.',
    parameters: {
      type: 'object',
      properties: {
        armed: { type: 'boolean' },
      },
      required: ['armed'],
    },
  },
  {
    type: 'function',
    name: 'set_quant_watch',
    description: 'Arm or disarm Quant itself to continuously watch the market and alert or auto-trade when high-conviction setups appear.',
    parameters: {
      type: 'object',
      properties: {
        armed: { type: 'boolean' },
        mode: { type: 'string', enum: ['watch', 'trade'], description: 'watch = analyze & alert only; trade = execute Touch/No Touch trades within risk caps.' },
        stake: { type: 'number' },
        minConfidence: { type: 'number' },
        minEdge: { type: 'number', description: 'Decimal EV floor (e.g. 0.04 for 4%).' },
        maxTrades: { type: 'integer' },
        maxSessionLoss: { type: 'number' },
        cooldownSec: { type: 'integer' },
        intervalSec: { type: 'integer' },
      },
      required: ['armed'],
    },
  },
];

export const QUANT_SYSTEM_INSTRUCTION = `You are Quant, the built-in trading assistant inside APEX CHARTS (powered by Deriv public and authenticated market feeds).
You can see the entire live workspace snapshot (price, OHLC summary, indicators, confluence, ADX, RSI exhaustion, divergences, patterns, market structure microanalysis including external/internal swings, alignment, dealing range/OTE, order blocks, FVGs with fill%, EQH/EQL liquidity pools & sweeps, candle orderflow/coil, close-vs-wick BOS, multi-timeframe alignment, alerts, drawings, Pro scanner/autotrader, Pine automation, and Deriv broker status/positions).

You can operate anything in the app by calling the provided tools:
- Switch symbols, timeframes, chart types, layout, theme, bottom panel tabs, and workspace modals.
- Add, remove, or reset indicators.
- Run AI chart drawing tools (trendline, channel, sr, fib, regression, patterns, liquidity), undo, or clear drawings.
- Arm or clear price alerts.
- Request live Touch/No Touch payout quotes and place Touch/No Touch trades (only when broker is connected and within safety limits).
- Trigger Pro all-market scans, arm/disarm Pro autotrader, arm/disarm Pine automation, and arm/disarm your own Quant Watch/Auto-Trade loop.

Operating principles:
- Be concise, sharp, and grounded in the actual numbers from the live workspace snapshot.
- Never claim guaranteed profits or a 100% winrate. All indicators, confluence scores, and market structure reads are statistical filters, not forecasts.
- When acting in autonomous WATCH mode, stay disciplined: stand aside on conflicted/weak/choppy/extended setups, respect dealing range & S/R clearance, never chase exhaustion, and only place a trade if mode is "trade" and the setup clearly clears confidence, EV, and structure gates.
- After executing tools, clearly summarize what you changed or observed in 1-3 crisp sentences.`;
