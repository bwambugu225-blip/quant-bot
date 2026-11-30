# SYNTH DESK

A chart-first desk for **Deriv synthetic indices**. It imports 1,000 ticks per
market, builds candles on a 19-timeframe ladder and fixed tick-count bars, draws
a live AI read and its nearest levels on the price plot, and places **manual
Touch / No Touch** contracts. Money is shown in **KES**; the default stake is
**KES 0.35**.

It is a charting and manual-execution tool. Every reading is computed from the
tape it imported; nothing is pre-baked and no reading is a promise about the
next tick.

## What it does

- **Live chart, first.** SVG candles / Heikin-Ashi / line / area over 19
  timeframes (`5s … 15m`), plus fixed tick bars (10/25/50/100/200 ticks) and a
  raw tick line. Drag to pan, wheel or pinch to zoom, double-click or `⟲` to
  return to the live edge. Crosshair OHLC readout, volume histogram, price axis
  and a last-price tag.
- **Advanced layers.** EMA 9/21, SMA 50, Bollinger, SuperTrend, VWAP and
  Parabolic SAR overlays; every registry indicator can be added as a
  price-scale study or its own pane via **+ Indicator**; horizontal and trend
  line drawings stay per symbol in `localStorage`.
- **Live AI read on the chart.** A floating card states the measured bias
  (`BULLISH` / `BEARISH` / `NEUTRAL`), conviction, four factors (trend,
  momentum, volatility, location), the evidence sentence and the play it
  implies. Nearest swing **resistance / support** are drawn on the price plot.
  The card collapses to a pill, the `AI READ` chip hides it, and **Use** sets
  the trade barrier to the play.
- **Collapsible market watch.** Searchable, grouped by index family, with live
  price and session change. It starts collapsed so the chart owns the screen;
  the top-bar **Markets** button, the symbol block and the header chevron reopen
  it. The choice is remembered.
- **Manual Touch / No Touch desk.** Barrier set as a percentage of spot or
  picked straight off the chart, quick expiry and stake presets, and both sides
  quoted live before you commit. Open contracts and recent settlements sit
  directly under the ticket.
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
    TradePanel.jsx      Touch / No Touch ticket + open / recent positions
    StatusBar.jsx       feed health, tick rate/age, import, session P&L
    Modals.jsx          Modal, LoginModal, IndicatorPicker, Logs
  lib/
    derivClient.js      public market WS + authed trading WS + reconnect/health
    oauth.js            OAuth 2.0 PKCE (authorize URL, token exchange, refresh)
    symbols.js          synthetic catalogue + per-symbol pip size
    marketStore.js      1000-tick import, candles for every timeframe, tick bars
    indicators.js       the indicator library (classic TA + quantitative family)
    indicatorRegistry.js registry used by studies and the picker
    studies.js          study definitions and series resolution
    insight.js          the live chart read: ATR-normalised factor vote + levels
    contracts.js        Touch / No Touch vocabulary, barrier + proposal building
    terminal.js         execution state: proposal → buy → settlement, session
    useTerminal.js      React binding + session refresh
    usePayout.js        live payout quoting
    chartView.js        DOM-free visible window / zoom / pan maths
    volume.js           calculated volume from the tick tape
    format.js           KES money, stake conversion, defaults
    ticker.js           shared 1s tick in a Worker (hidden-tab safe)
```

The chart and UI are our own — dependencies are only `react`, `react-dom` and
Vite. The connection layer uses the real Deriv public market socket plus the
authenticated trading socket.

## Notes

- **Market data needs no login.** 1,000 ticks are imported per subscribed
  symbol, then live ticks stream in. The market socket reconnects forever and
  revives on focus / online / visibility.
- **The AI read is rule-based and transparent.** Seven factors vote in ATR
  units, so the read is scale-free across R_75 and JD100; a range-bound tape is
  capped below trend-grade conviction. It describes the sample on screen.
- **Price precision follows the market.** `decimalsFor(sym)` is the single
  source for quote, barrier, axis and level formatting.
- **Calculated volume.** Deriv publishes no traded volume; `volume.js` derives
  it from move size and elapsed time, normalised by the symbol's own median
  move. `candle.ticks` stays the raw count.

## Tests

`tests/` uses Node's built-in test runner. `tests/helpers.mjs` builds
deterministic tick tapes and a fake client; only the socket boundary is faked.

Suites cover the store and tick bars, the indicator library and the quantitative
family, studies, the chart window maths, contracts and barriers, KES money, the
live insight engine, terminal execution state and the connection layer.

## Deployment

Vercel runs `scripts/build-site.sh` (see `vercel.json`), which builds
deriv-replica and assembles `public_out/` with the build at the root and
`callback.html` alongside it. The only rewrite sends non-asset paths to
`/index.html` (the SPA); `/callback.html` is served as a real static file.
