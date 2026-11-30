# Repository notes

## What this repo contains

A single application: **SYNTH DESK** in `deriv-replica/` — a chart-first
terminal for **Deriv synthetic indices**. It imports 1000 ticks per market into
a 19-timeframe ladder, folds them into time bars, fixed-tick bars and a raw tick
chart, computes 40+ indicators and chart studies, writes a live market read on
the chart, and places **manual Touch / No Touch** contracts with a barrier set
by percentage or picked straight off the chart. The connection layer is the real Deriv public market socket plus the
authenticated trading socket; the chart and UI are our own, with no Deriv UI
packages.

The old strategy builder, backtester, digit autotraders, scan/tune engines,
marketing clone, payments paths and the `bot.html` dashboard are gone. What
remains is charting, the live read and manual Touch / No Touch execution.

## deriv-replica

```bash
cd deriv-replica
npm install
npm run dev       # vite dev server on port 12000
npm run build     # emits ./dist
npm run preview   # serve built output on port 12000
npm test          # node --test tests/*.test.mjs
```

Dependencies are only `react` + `react-dom` (deps) and `@vitejs/plugin-react` +
`vite` (dev). No Deriv UI packages; the chart is SVG.

Verification: `npm test`, then `npm run build`, then serve the build and drive it
in a browser. The feed is live, so prices, candles and payouts should populate
without logging in. Run `npm test` before pushing — CI
(`.github/workflows/ci.yml`) runs the same command.

### Layout

```
src/
  main.jsx              boot; completes OAuth PKCE on the /callback route
  App.jsx               shell: top bar, watchlist, chart toolbar, dock, status bar
  components/           Chart, TradePanel, Watchlist, StatusBar, Modals
  lib/                  derivClient, oauth, symbols, marketStore, indicators,
                        indicatorRegistry, studies, contracts, terminal,
                        useTerminal, usePayout, insight, chartView, format,
                        volume, ticker
```

## Market data: 1000 ticks → 19 timeframes

- `derivClient.connectMarket()` opens the public market socket
  (`wss://api.derivws.com/trading/v1/options/ws/public`, no auth).
  `subscribeMarket` requests **1000 ticks** per symbol (`IMPORT_TICKS` in
  `marketStore.js`) and streams live ticks after.
- `marketStore.js` `onHistory(sym, times, prices)` seeds the tick buffer and
  `bucketTicks` aggregates into candles for every timeframe; `onTick` extends
  the live candle and opens a new one on the bucket boundary.
- `TIMEFRAMES` is the 19-entry ladder `5s … 15m` (`TF_SEC` maps id → seconds);
  `5s` is the default so a 1000-tick import (~33 min) gives ~400 candles.
- The same tape is folded into **fixed-tick-count bars** (`TICK_BAR_SIZES` =
  `10 25 50 100 200`) via `bucketTicksByCount`, and `tickBars(sym, size)` reads
  them. The chart header switches between Time / Tick bars / raw Tick chart.
- `candles()` returns a **fresh array with the last candle cloned** on every
  read. The chart and live read consume it immutably and React needs a new
  reference to re-render; returning the internal array froze the chart after
  mount.

### Price precision

Deriv sends raw JSON numbers (`1296.20` arrives as `1296.2`), so a price must be
formatted at the symbol's own precision before display. `symbols.js` pins each
symbol to its authoritative `pip_size` (`R_10`/`R_25` = 3, `R_50`/`R_75` = 4,
`R_100`/`1HZ*V` = 2, `stpRNG*` = 1). `decimalsFor(sym)` returns that pip size and
is what the quote, barrier, chart axis and AI levels format with.

### Calculated volume (`volume.js`)

Deriv synthetics publish no traded volume, so volume is derived from the tape:
`volume(tick) = sqrt(move / unit) × max(1, dt / cadence)`. `unit` is the median
absolute move of the recent tape, so the reading is self-calibrating and a
median tick reads ≈ 1.0 on every symbol regardless of price scale. The square
root keeps a jump heavier than an ordinary tick without letting one move swamp
the window. `marketStore` folds this into `candle.volume` for every timeframe and
tick bar; `candle.ticks` stays the raw count. `volumeActivity` measures the last
window against the scale of the whole tape passed in.

Cadence: classic volatility and bull/bear indices tick every 2s; `1HZ*`, Step
and every `JD*` Jump index tick every 1s.

## Indicators and studies

`indicators.js` returns **aligned series** for every indicator (null before
warm-up), so the chart, the live read and any consumer read identical
values. The library covers SMA/EMA/WMA/DEMA/TEMA/Hull, RSI, MACD, Bollinger,
Keltner, Donchian, ATR, ADX/DI, Stochastic, Stoch RSI, Williams %R, CCI, ROC,
Momentum, Aroon, Ichimoku, SuperTrend, VWAP, OBV, MFI, Volume, TRIX, Alligator,
Awesome Oscillator, Chaikin MF, Klinger, Fisher, Vortex, DPO, Ease of Movement,
Force Index, Ultimate Oscillator, Parabolic SAR, pivot points and volume
profile. A quantitative family adds z-score, efficiency ratio, choppiness, Hurst,
fractal dimension, entropy, skew, kurtosis, CUSUM and Kalman.

`indicatorRegistry.js` is the single registry the chart and analysis share:

- `INDICATORS` — one entry per indicator (`label`, `params`, `outputs`,
  `panel`, `series`, `bands`).
- `defaultParamsFor(name)` and `defaultStudy(name)`, which `studies.js` uses.
- `operandSeries(candles, operand)` resolves indicator/price/const operands.

`studies.js` turns a registry entry into `{ name, params, panel }` and
`studyOutputs` resolves its series through the registry, so a line on the chart
comes from the same code as the analysis reading. `defaultPanel(name)` splits
price-scale overlays (`main`) from own-pane studies (`sub`). Fixed pane ranges
exist for RSI/Stochastic/MFI/Williams %R/ADX/Aroon.

## Chart (`Chart.jsx` + `chartView.js`)

- Self-contained SVG: candles / Heikin-Ashi / line / area, volume histogram,
  price-scale overlays (EMA/SMA/BB/SuperTrend/VWAP/PSAR/Ichimoku/…) and each sub
  study in its own pane. A price floor of 120px bounds how many sub panes fit.
- **Barrier overlay**: the Touch / No Touch barrier and spot are drawn on the
  price axis, so the distance you are trading is visible while you set it.
- **Drawings**: horizontal line and trend line. Click the tool in the header,
  then click the chart. Drawings are stored per symbol and persisted to
  `localStorage` (`deriv_chart_drawings`). “Pick on chart” also reads the clicked
  price to set the trade barrier.
- The view is a horizontal window over the candle buffer — drag to pan, wheel or
  pinch to zoom, double-click or `⟲` to snap back to the live edge. While at the
  live edge it follows new candles; panned back it holds its place. The maths
  lives in `chartView.js` (`visibleWindow` / `zoomWindow` / `panWindow`) and is
  DOM-free.
- The `+ Indicator` button opens `IndicatorPicker` (every registry indicator,
  grouped by panel); each legend entry has an `×`.
- **Live AI read** (`insight.js` + `Chart.jsx`). A floating card on the chart
  states the measured bias (`BULLISH` / `BEARISH` / `NEUTRAL`), a conviction
  score, four factors (trend, momentum, volatility, location), one sentence of
  evidence and the play it implies. The nearest swing resistance and support are
  drawn on the price plot as `RES` / `SUP` lines. The card collapses to a pill
  and the `AI READ` chip in the layer bar hides it.

`insight.js` is pure and scale-free: every distance is expressed in ATR units,
then the seven factors vote with magnitude and weight, so price sitting at the
top of a quiet range does not read as a strong trend. `swingLevels` finds the
nearest pivot above and below spot. The output describes the sample on screen;
it is not a forecast.

## Manual Touch / No Touch trading

`contracts.js` is the trade vocabulary:

- `TOUCH_SIDES` (`touch` → `ONETOUCH`, `no_touch` → `NOTOUCH`), `TOUCH_UNITS`
  (minutes / hours / days) and `touchContract`.
- `deriveBarrier(spot, direction, distance, pipSize)`, `distanceInPrice`,
  `priceInPoints`, `barrierFromPercent`, `percentFromBarrier`,
  `buildTouchProposal` and `buildProposal`.

**Barrier distance is a percentage of spot, not a pip offset.** Deriv rejects a
barrier that sits too close to spot (“Barrier must be at least N pips away”), so
the desk defaults to 0.25% above/below and offers 0.1 / 0.25 / 0.5 / 1 / 2%
presets. `barrierFromPercent` rounds to the symbol's pip size; “Pick on chart”
takes an absolute price and the panel shows the implied percentage.

**Payout preview is quoted live.** `usePayout` asks the public gateway for a
proposal and refreshes on symbol / stake / barrier / duration change. The public
gateway rejects KES for synthetics (“Invalid payout currency”), so the quote and
its sizing use the venue's pricing currency (USD when the display currency is
KES) and the result is presented in shillings via `format.js`. The buttons show
the quoted payout and the percentage over stake; “No quote” means the venue
offers no return at that distance (usual for No Touch at a far barrier).

`terminal.js` is the manual execution state: market data, selection, session
bookkeeping, proposal → buy → contract settlement, proposal timeout, and the
rolling execution-latency stats. It persists the selected market/timeframe and
survives a reload. `useTerminal` owns the client, the session restore/refresh and
the React snapshot; there is no auto-strategy, scanner or tuning loop.

## Connection layer

- `derivClient.js` — public market socket for ticks/history (no auth);
  authenticated trading socket for balance, proposals, buys and contracts.
  Auth ladder: REST accounts → WS `authorize` →
  `POST /trading/v1/options/accounts/{id}/otp` → direct WS with the OTP URL.
  `requestContractsFor` (TTL-cached) and `requestPayout` are retained.
- **Permanent service.** The market socket reconnects forever on a jittered
  backoff; a watchdog rebuilds a socket silent for 45s. `_installNetHooks()`
  revives both sockets on `online`, `focus` and `visibilitychange`.
  `marketHealth()` feeds the status bar; market-state transitions are logged.
- **Hidden tabs keep ticking.** `ticker.js` runs a shared 1s tick in a Web Worker
  (window timers are throttled in hidden tabs; worker timers are not), with an
  interval fallback. Subscribers receive unsubscribe functions.
- **No self-logout.** `useTerminal` refreshes an OAuth session in place and never
  clears it on a transient failure; `oauth.js` only clears on a dead grant. The
  header keys off `state.loggedIn` (session alive), not `state.auth` (socket
  live), so a reconnect blip reads “reconnecting”, not “logged out”.
- `oauth.js` — Authorization Code + PKCE. Redirect URI is
  `<origin>/callback.html`, a static bridge that hands `code`/`state` to the SPA
  `/callback` route where `main.jsx` completes the exchange. A pasted API token
  remains as an advanced fallback.

## Currency

Every monetary figure is presented in KES (`format.js`: `CURRENCY='KES'`,
`USD_KES=130`, `kes`, `money`, `stakeLabel`, `stakeInKes`, `stakeFromKes`,
`minStakeKes`). The venue minimum is 0.35 in the account/quoted currency; for a
USD account that is `KES 45.50`, which is the default and minimum the desk shows.
A figure quoted by the exchange in another currency is converted for display.

## UI shell

`App.jsx` is the shell: a slim top bar (brand, markets toggle, feed, account),
the **collapsible** left `Watchlist` (search + grouped rows), the chart workspace
(symbol block, full timeframe ladder, chart modes, drawing tools, bar source,
layers, indicator picker, AI toggle) and the right **manual desk** with the
Touch / No Touch ticket and open/recent positions. There are no other dock tabs;
the chart and the trade ticket are the product. The watch list starts collapsed
and remembers the choice (`synth_watch_open`), so the chart is full width by
default.

`styles.css` is one flat, high-contrast palette — page `#07080a`, panels
`#0b0d10`, hairline `#191d23`, up `#33d69f`, down `#ff5c6c`, one acid-lime
signal `#d8ff4f`. Strong uppercase labels, tabular monospace numbers, solid
active pills and solid green/red trade buttons; no gradients or glows.

`StatusBar` shows feed state, symbol, tick rate, tick age, tick count, reconnects,
import progress, open contracts, session P&L and W/L.

## Tests and CI

`tests/` uses Node's built-in test runner (no extra dependency).
`tests/helpers.mjs` builds deterministic tick tapes and a fake client.

Suites: `marketStore.test.mjs`, `indicators.test.mjs`, `quant.test.mjs`,
`volume.test.mjs`, `studies.test.mjs` (registry → study → series resolution),
`chartView.test.mjs`, `contracts.test.mjs` (touch mapping, barrier derivation,
percentage round-trip, proposal), `money.test.mjs`, `insight.test.mjs` (bias on
up/down/flat tapes, ATR-normalised scoring, support/resistance bracketing and pip
rounding), `terminal.test.mjs` (manual execution state and session bookkeeping)
and `connection.test.mjs` (reconnect loop, stream health, `close()` against a
stub WebSocket).

## Deployment (Vercel)

`vercel.json` runs `scripts/build-site.sh`, which builds `deriv-replica` and
assembles `public_out/` with the build at the root and `callback.html` alongside
it. The only rewrite sends non-asset paths to `/index.html`; `callback.html` is a
real static file. `vite.config.js` keeps `base: '/'`. The build uses `npm ci`, so
lockfile drift fails loudly. Vite 8 requires Node ≥ 20.19 / 22.12; the version is
pinned in `.nvmrc` and `deriv-replica/package.json` (`engines.node`) — do not
remove those pins. Only `master` produces a Production deployment; branches get
Previews. `node_modules/`, `dist/` and `public_out/` are gitignored.
