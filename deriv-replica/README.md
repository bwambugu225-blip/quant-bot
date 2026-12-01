# SYNTH DESK

A chart-first desk for **Deriv's multi-asset catalogue**: synthetic indices,
forex, commodities, stock indices and crypto — 61 markets. It imports 10,000
ticks per market, builds candles on a 19-timeframe ladder and fixed tick-count
bars, draws a Groq AI read, its nearest levels and live market-structure marks,
and places **manual Touch / No Touch and Multipliers** contracts. A full-screen
chart mode adds one-click execution for both families without leaving the chart.
An opt-in **AI auto** gate can turn a fresh high-confidence Groq Touch / No Touch
read into an order, and an **AI WATCH** scan ranks setups across the catalogue.
Money is shown in **KES**; the default Touch stake is **KES 0.35** (Multipliers
start at the 1 USD equivalent).

It is a charting and execution tool: manual by default, with an opt-in AI auto
gate for Touch / No Touch. Every reading is computed from the tape it imported;
nothing is pre-baked and no reading is a promise about the next tick.

## What it does

- **Live chart, first.** SVG candles / Heikin-Ashi / line / area over 19
  timeframes (`5s … 15m`), plus fixed tick bars (10/25/50/100/200 ticks) and a
  raw tick line. Drag to pan, wheel or pinch to zoom, double-click or `⟲` to
  return to the live edge. Crosshair OHLC readout, **move-volume** histogram, price axis
  and a last-price tag.
- **Advanced layers.** EMA 9/21, SMA 50, Bollinger, SuperTrend, VWAP and
  Parabolic SAR overlays; every registry indicator can be added as a
  price-scale study or its own pane via **+ Indicator**; horizontal and trend
  line drawings stay per symbol in `localStorage`.
- **Groq AI read on the chart.** A floating card states the bias (`BULLISH` /
  `BEARISH` / `NEUTRAL`), confidence, four factors (trend, momentum, volatility,
  key levels) and the evidence. Add a Groq key from the header; without one the
  card asks you to connect rather than showing a rule-based substitute. Nearest
  swing **resistance / support** are drawn on the price plot. The card collapses
  to a pill, the `AI READ` chip hides it, and **Use** sets the trade barrier to
  the play.
- **AI auto + AI watch.** Arm the gate in the trade desk to let a fresh Groq read
  place a Touch / No Touch order only after the confidence, freshness, cooldown,
  open-contract and session-trade checks pass. It is off on reload and limited to
  one contract at a time (default 72% confidence, 3 trades, 90s cooldown). The
  watchlist's **AI WATCH** block is a deterministic 12s price-action scan of every
  subscribed market; click a row to load it for the Groq read.
- **Market structure on the chart.** Confirmed pivots are labelled
  `HH / HL / LH / LL`; support and resistance are drawn as labelled lines and
  break-of-structure (`BOS`) / change-of-character (`CHoCH`) levels are marked
  with their price. The AI card repeats the structure read.
- **Full-screen chart + one-click trades.** `⛶` hides the shell and shows the
  chart, AI read and one-click execution. Touch / No Touch quotes 2m–1h on
  synthetics (2m minimum), 1d–30d on forex/commodities and 7d–90d on indices;
  Multipliers show
  live commission and leverage. Both share the desk's barrier, stake and mode;
  `Esc` or `EXIT ⤡` returns.
- **Collapsible multi-asset watch.** Searchable, grouped into Forex,
  Commodities, Stock Indices, Crypto and the synthetic families, with live price
  and session change. All 61 supported markets are subscribed. It starts
  collapsed so the chart owns the screen; the top-bar **Markets** button, the
  symbol block and the header chevron reopen it. The choice is remembered.
- **Manual Touch / No Touch desk.** Barrier set as a percentage of spot or
  picked straight off the chart, asset-appropriate expiry and stake presets, and
  both sides quoted live before you commit. Open contracts and recent
  settlements sit directly under the ticket.
- **Manual Multipliers desk.** Leveraged long/short with no expiry: choose the
  venue multiplier ladder (`50…500` synthetics, `100…800` forex/commodities/
  crypto), see the quoted commission and stop-out, and close a position at market
  from its row. Crypto markets offer Multipliers only; stock indices offer Touch
  only, and the mode switch disables what the venue does not list.
- **Feed instrumentation.** Health state, tick rate, tick age, tick count,
  reconnects, import progress, open contracts and session P&L in the bottom
  status bar.

## Commands

```bash
cd deriv-replica
npm install
npm run dev       # vite dev server on port 12000
npm run build     # emits ./dist
npm run preview   # serve the build on port 12000
npm test          # node --test tests/*.test.mjs
```

Run `npm test` before pushing. CI runs the same command and the Dependabot
auto-merge workflow only merges a green `test` job.

## Architecture

```
src/
  main.jsx              boot; completes the OAuth PKCE exchange on /callback
  App.jsx               shell: top bar, collapsible watch, chart, trade desk
  components/
    Chart.jsx           SVG candles/line/area, overlays, studies, drawings,
                        crosshair, barrier + AI levels, AI card
    Watchlist.jsx       searchable market watch
    TradePanel.jsx      Touch / Multipliers ticket + open / recent positions
    QuickTrade.jsx      one-click strip for the full-screen chart
    AiAutoPanel.jsx     confidence gate for the Groq auto trader
    ChatPanel.jsx       Groq assistant with desk tools
    GroqSettings.jsx    local API-key settings
    StatusBar.jsx       feed health, tick rate/age, import, session P&L
    Modals.jsx          Modal, LoginModal, IndicatorPicker, Logs
  lib/
    derivClient.js      public market WS + authed trading WS + reconnect/health
    oauth.js            OAuth 2.0 PKCE (authorize URL, token exchange, refresh)
    symbols.js          61-market catalogue, pip size, modes, expiries, leverage
    marketStore.js      10,000-tick import, candles for every timeframe, tick bars
    indicators.js       the indicator library (classic TA + quantitative family)
    indicatorRegistry.js registry used by studies and the picker
    studies.js          study definitions and series resolution
    groq.js             Groq analysis + assistant, key storage, throttling
    aiContext.js        compact candle/setup context and strict JSON validation
    aiTrader.js         pure confidence/risk gate for AI auto Touch orders
    marketWatch.js      deterministic setup scoring for the AI WATCH list
    contracts.js        Touch/Multipliers vocabulary, barriers + proposal building
    terminal.js         execution state: proposal → buy → settlement, session
    useProposal.js      full proposal quote (commission / stop-out)
    useTerminal.js      React binding + session refresh
    usePayout.js        live payout quoting
    chartView.js        DOM-free visible window / zoom / pan maths
    volume.js           move volume from the tick tape
    format.js           KES money, stake conversion, defaults
    ticker.js           shared 1s tick in a Worker (hidden-tab safe)
```

The chart and UI are our own — dependencies are only `react`, `react-dom` and
Vite. The connection layer uses the real Deriv public market socket plus the
authenticated trading socket.

## Notes

- **Market data needs no login.** 10,000 ticks are imported per subscribed
  symbol, then live ticks stream in. The market socket reconnects forever and
  revives on focus / online / visibility. Deriv caps one socket at 40
  subscriptions, so the terminal transparently spreads 61 markets over a second
  public socket; the selected market is always subscribed first.
- **The Groq AI read is model-generated, not a promise.** The app sends the last
  120 bars, live price, structure setup and indicators to Groq and validates a
  strict JSON reply. It is throttled to one call per closed bar; without a key
  the card asks you to connect instead of showing a rule-based substitute. It
  describes the sample on screen.
- **Price precision follows the market.** `decimalsFor(sym)` is the single
  source for quote, barrier, axis and level formatting.
- **Move volume.** Deriv publishes no traded volume; `volume.js` derives it from
  the price movement each tick carries — `|Δprice| / typicalMove(symbol)` —
  normalised by the symbol's own median move. A flat tick is zero and a move
  four typical steps carries four units. There is no raw tick-count or clock
  term in the reading; `candle.ticks` stays separately visible.

## Tests

`tests/` uses Node's built-in test runner. `tests/helpers.mjs` builds
deterministic tick tapes and a fake client; only the socket boundary is faked.

Suites cover the 61-market catalogue and its modes/ladders, the store and tick
bars, the indicator library and the quantitative family, studies, the chart
window maths, Touch and Multiplier contracts, KES money and Multiplier minimums,
the Groq assistant's no-order-tool guard, the AI-auto confidence/risk gate and
setup ranking, terminal execution state (including MULTUP/MULTDOWN and market-sell
closing) and the connection layer (including second-socket overflow).

## Deployment

Vercel runs `scripts/build-site.sh` (see `vercel.json`), which builds
deriv-replica and assembles `public_out/` with the build at the root and
`callback.html` alongside it. The only rewrite sends non-asset paths to
`/index.html` (the SPA); `/callback.html` is served as a real static file.
