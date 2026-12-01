# Repository notes

## What this repo contains

A single application: **SYNTH DESK** in `deriv-replica/` — a chart-first
terminal for **Deriv's multi-asset catalogue** (synthetic indices, forex,
commodities, stock indices and crypto). It imports 10,000 ticks per market into
a 19-timeframe ladder, folds them into time bars, fixed-tick bars and a raw tick
chart, computes 40+ indicators and chart studies, writes a live market read plus
a price-action/market-structure verdict on the chart, and places **manual Touch /
No Touch and Multipliers** contracts. An opt-in **AI auto** path can turn a fresh
AI Touch / No Touch read into an order after a confidence and risk gate. Touch/No Touch barriers are set by
percentage, picked off the chart or dragged directly on it; Multipliers are
leveraged long/short positions with live commission and stop-out, closed at
market from the position row. A **full-screen chart mode** carries one-click
execution for both families, and the chart marks support/resistance, swing
labels, BOS and CHoCH live. The connection layer is the real Deriv public market
socket plus the authenticated trading socket; the chart and UI are our own, with
no Deriv UI packages. The watchlist carries all 61 supported markets.

The old strategy builder, backtester, single-market strategy engines, scan/tune
engines, marketing clone, payments paths and the `bot.html` dashboard are gone.
Execution is manual by default, with locally armed Buy Stop / Sell Stop / Buy
Limit / Sell Limit entries that fire when price reaches the trigger. The only
strategy automation is **AI auto**, which is off until armed, uses a fresh AI
read, and is limited to Touch / No Touch. What remains is charting, the live
read, market-structure analysis, a deterministic cross-market setup scan and
Touch / No Touch + Multipliers execution.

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
  components/           Chart, TradePanel, QuickTrade, AiAutoPanel, ChatPanel,
                        Watchlist, StatusBar, Modals
  lib/                  derivClient, oauth, symbols, marketStore, indicators,
                        indicatorRegistry, studies, contracts, terminal,
                        useTerminal, usePayout, useProposal, priceAction, aiEngine,
                        aiContext, aiTrader, marketWatch, chartView, format, volume,
                        ticker
```

## Markets and manual contract modes

- `symbols.js` carries **61 markets**: 25 forex pairs, 2 commodities, 12 stock
  indices, 2 crypto pairs and 20 synthetic indices (5 classic volatility, 7
  one-second volatility, 5 Jump, 1 Step, 2 Bull/Bear). It also owns
  `modesFor(sym)`: synthetic/forex/commodity markets list both Touch and
  Multipliers, stock indices list Touch only, and crypto lists Multipliers only.
  A persisted symbol that is no longer in the catalogue falls back to `R_75`.
- `multiplierPresets(sym)` is the venue ladder per family (`50…500` on
  synthetics, `100…800` elsewhere) and `touchPresets(sym)` is the expiry ladder
  (`2m…1h` synthetics; `1d…30d` forex/commodities; `7d…90d` indices). The
  presets mirror what `contracts_for` publishes so the desk does not quote a
  duration or leverage the venue rejects.
- `contracts.js` builds both proposals. Touch carries barrier + duration;
  `buildMultiplierProposal` sends `MULTUP`/`MULTDOWN` with stake and multiplier,
  no barrier and no expiry. `terminal.placeMultiplier` and
  `terminal.closePosition` own the manual lifecycle; a close is a market `sell`.
- The multiplier ticket quotes the full proposal through `useProposal`, because
  these contracts return `payout: 0` and carry `commission` and
  `limit_order.stop_out` instead. The stake minimum is 1 USD equivalent
  (`venueMin(currency, 'multiplier')`) versus 0.35 USD for Touch.

## Market data: 10,000 ticks → 19 timeframes

- `derivClient.connectMarket()` opens the public market socket
  (`wss://api.derivws.com/trading/v1/options/ws/public`, no auth).
  `subscribeMarket` requests **5,000 ticks** (`HISTORY_PAGE`), then the terminal
  asks `requestOlderHistory` for a second 5,000-tick page until **`IMPORT_TICKS`**
  (`10,000` in `marketStore.js`) has landed, and streams live ticks after.
  Deriv caps one socket at 40 subscriptions, so `subscribeMarket` queues and
  spills the overflow onto a second public socket (`connectMarketAux`). The
  selected symbol is subscribed first.
- `marketStore.js` `onHistory(sym, times, prices)` **merges pages in epoch order**
  (a duplicate page is idempotent), trims to `MAX_TICKS` and rebuilds the candle
  series; `onTick` extends the live candle and opens a new one on the bucket
  boundary.
- `TIMEFRAMES` is the 19-entry ladder `5s … 15m` (`TF_SEC` maps id → seconds);
  `5s` is the default; 10,000 ticks span ~2.8–5.5 h depending on the symbol's
  1s/2s cadence, giving hundreds of 5s bars and real history on every timeframe.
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
`R_100`/`1HZ10V…1HZ100V` = 2, `1HZ15V`/`1HZ30V` = 3, `stpRNG*` = 1; forex majors 5, JPY crosses 3, gold 2,
BTC 3, ETH 5). `decimalsFor(sym)` returns that pip size and is what the quote,
barrier, chart axis and AI levels format with.

### Move volume (`volume.js`)

Deriv synthetics publish no traded volume, so volume is the **price movement the
tape carries**:

    volume(tick) = |price(t) − price(t−1)| / typicalMove(symbol)

`typicalMove` is the median absolute move of the recent tape, so the reading is
self-calibrating and one typical tick reads 1.0 on every symbol regardless of
price scale. A flat tick is zero; a move four typical steps carries four units.
There is no clock term: volume is not raw tick count and not elapsed time.
`marketStore` sums this into `candle.volume` for every timeframe and every tick
bar; `candle.ticks` stays the raw count, so “how many ticks” and “how much price
moved” remain separately visible. `volumeActivity` measures the last window
against the scale of the whole tape passed in.

Cadence (`tickSeconds`) is retained for display/context: classic volatility and
bull/bear indices tick every 2s; `1HZ*`, Step and every `JD*` Jump index tick
every 1s.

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

- Self-contained SVG: candles / Heikin-Ashi / line / area, **move-volume**
  histogram, price-scale overlays (EMA/SMA/BB/SuperTrend/VWAP/PSAR/Ichimoku/…)
  and each sub study in its own pane. A price floor of 120px bounds how many sub
  panes fit. The newest candle stops short of the price axis by an adjustable
  right margin (`Space`: Off / 5 / 10 / 25 / 33 / 50% of the plot), persisted in
  `deriv_chart_right_pad`; the 5% default keeps the live candle and its wick
  clear of the axis tags while `33%` opens a third of the plot as free space.
  `chartView.drawWidth` owns the maths.
- **Live market structure marks**: confirmed swing pivots are labelled
  `HH / HL / LH / LL`, the AI levels draw `S`/`R` support and resistance lines,
  and `BOS` / `CHoCH` levels are drawn as labelled dashed lines. The AI card also
  carries a `STRUCTURE` row with the same values.
- **Full-screen chart mode**: the `⛶` control (or the chart's full-screen button)
  hides the shell and shows only the chart, its AI card and a **one-click
  Touch / No Touch strip** (`QuickTrade.jsx`). `Esc` or `EXIT ⤡` returns to the
  desk; the quick strip shares the dock's barrier and stake and quotes both
  sides live.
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
- **AI read** (`aiEngine.js` + `Chart.jsx`). A floating card shows the model's
  bias, confidence, four factors and nearest levels; see the AI section
  below. The card collapses to a pill and the `AI READ` chip hides it.

## AI auto and the desk scan

- **`aiTrader.js` is the gate, not the analyst.** `aiTouchPlan` receives the
  latest normalized AI insight, spot, the current ticket (stake, duration,
  unit), the market's modes and the session counters. It returns an order only
  when every condition holds: AI auto is armed, the session is authorised, the
  market feed is live, the market offers Touch, no contract is open or in flight, the session trade cap
  is not reached, the cooldown has elapsed, the read is fresh and not already
  processed, bias is bullish/bearish, confidence clears `minConfidence`, and the
  model named a `touch` or `no_touch` side. Touch follows the bias (above when
  bullish, below when bearish); No Touch puts the barrier against the bias.
  Barrier distance is `distancePct` when set, otherwise the symbol default
  (0.25%); No Touch gets at least 0.5% so the venue can quote it.
- **Arming is session-only.** `synth_ai_auto` persists the confidence gate,
  trade cap, cooldown and distance, but `enabled` always loads false. Arming
  requires a logged-in session; it switches the desk to Touch /
  No Touch. Arming marks the current read as processed, so the first order must
  come from the next fresh read. Defaults: 72% confidence, 3 trades, 90s cooldown,
  one contract at a time.
- **App wiring.** `App.jsx` computes the plan every render and an effect places
  `terminal.placeTouch` only when `aiPlan.ok`; it records the insight timestamp,
  increments the trade counter and logs/toasts the action. The gate is rendered
  in `AiAutoPanel.jsx` at the top of the trade desk with ARM/DISARM, the
  confidence slider, distance override, trade count and reset. The chart's AI
  card shows an `AUTO` badge while armed.
- **The assistant can arm it, never order.** `ASSISTANT_TOOLS` has
  `set_ai_auto` (enabled, optional `min_confidence`) and
  `propose_pending_order`, which only stages a stop or limit entry for
  confirmation. The assistant system prompt keeps execution behind the gate.
- **`marketWatch.js` is a deterministic scan.** While the watchlist is open,
  `App.jsx` runs `analyzePriceAction` over every subscribed market every 12s,
  keeps confirmed/armed/late setups with a bias, and ranks them by quality plus
  state. `Watchlist.jsx` shows the top five in an `AI WATCH` block; clicking one
  selects the market for the chart and AI read. It spends no API calls and is
  not a second trading engine.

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

`terminal.js` is the execution state: market data, selection, session
bookkeeping, proposal → buy → contract settlement, proposal timeout and rolling
execution-latency stats. It persists the selected market/timeframe and survives
a reload. Orders come from the manual desk, the full-screen one-click strip or a
triggered pending order; there is no strategy engine. `useTerminal` owns the
client, the session restore/refresh and the React snapshot.

### Pending stop / limit entries

`pendingOrders.js` maps four local order types — `buy_stop`, `sell_stop`,
`buy_limit`, `sell_limit` — to a direction and a trigger side.
`validatePendingOrder` rejects a trigger on the wrong side of spot (rounded to
the symbol's pip) and `pendingHit` fires on a cross. `terminal.armPendingOrder`
persists armed orders in `deriv_pending_orders`; `_scanPending` runs on every
tick for the order's own symbol (even when another market is selected) and
places the matching `MULTUP` / `MULTDOWN` market order through `placeMultiplier`.
It waits while the socket is down or a proposal is in flight, so only one entry
fires at a time. Pending orders are Multipliers only: the venue has no
pending-order API, and Touch is an expiring contract. The desk and the
full-screen strip both show the trigger, percent presets and the pending list.
An AI proposal is staged behind a confirmation modal in `App.jsx` and is only
armed when the trader clicks it.

## Price action and live structure

`priceAction.js` is the trade filter, not a forecast. `analyzePriceAction`
labels confirmed swing structure (HH/HL/LH/LL via pivots that need bars on both
sides), the last fair-value gap, extension from EMA20 in ATR units, RSI and the
latest bar's anatomy. It returns `state: wait | armed | confirmed | late`:

- **confirmed** requires price at value (EMA20 ± 0.8 ATR or inside the FVG) and a
  closed-bar trigger (engulfing, rejection wick, close back through EMA20 or a
  momentum turn) in the structure's direction.
- **late** refuses an entry when price is >2.2 ATR from value, RSI is at an
  extreme, or the trigger candle body is >2.2 ATR. Nothing chases.
- **armed** means price is at the level but the trigger has not printed; **wait**
  means the setup is not there.
- The module also returns the structural target/stop, quality score, the
  demand/supply zone the chart shades, the latest break-of-structure (`bos`)
  and change-of-character (`choch`) events, plus `labelSwings` marks so the
  chart can print `HH / HL / LH / LL` at confirmed pivots. The AI card repeats
  the same structure read in its `STRUCTURE` row.

Touch contracts settle at expiry; Multipliers have no expiry and are closed with
a market `sell` from the position row. The “take profit” selector is the **quoted
payout return at entry**, not an early-exit order. The panel says so.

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
- **Two public market sockets.** Deriv caps one socket at 40 subscriptions, so
  the 61-market catalogue is spread over `mws` and `mws2`. The second opens only
  when the queue overflows; lost subscriptions are queued and replayed on
  reconnect. `marketHealth()` still tracks the primary socket.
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

The header has a **KES / USD switcher** (`synth_display_currency`). It only
changes presentation. The placed order uses the account currency; previews are
quoted in USD because the public gateway rejects KES.
`format.js` owns the policy: `CURRENCY='KES'`, `DEFAULT_STAKE=0.35`,
`USD_KES=130`, `convert`, `fmtCurrency`, `kes`, `money(v, accountCurrency,
displayCurrency)`, `stakeLabel`, `roundMoney` and `venueMin`. `venueMin(currency,
mode)` returns 0.35 USD / 45.50 KES for Touch and 1 USD / 130 KES for
Multipliers; the stake field, presets, manual desk and full-screen strip all
floor at the mode's value. A figure quoted by the exchange in another currency is
converted for display only.

The barrier on the chart is **draggable**: a hit strip along the barrier line and
the tag both capture the pointer and call `onBarrierChange`, so dragging locks a
price and the manual panel shows `LOCKED` instead of following spot. The AI
`Use` button and `Pick on chart` produce the same locked state.

## UI shell

`App.jsx` is the shell: a slim top bar (brand, markets toggle, feed, KES/USD
switch, account), the **collapsible** left `Watchlist` (search + grouped rows),
the chart workspace (symbol block, full timeframe ladder, chart modes, drawing
tools, bar source, layers, indicator picker, AI toggle, full-screen button) and
the right **trade desk** with the manual Touch / No Touch controls and open and
recent contracts. The watch list starts collapsed (`synth_watch_open`) so the
chart is full width by default. The chart's setup card shows the price-action
state, quality, target/stop and BOS / CHoCH; a confirmed setup also draws its
target and demand/supply zone.

`styles.css` is an institutional dark palette with layered depth: page
`#08090c`, panels `#0c0f13`, hairlines `#1e232c`, up `#33d69f`, down `#ff5c6c`,
signal `#c9f24d`, Space Grotesk display type and JetBrains Mono numbers. Panels,
the chart, the AI card and the trade ticket sit on the page with soft shadows
and inset highlights; the chart keeps the strongest presence.

`StatusBar` shows feed state, symbol, tick rate, tick age, tick count, reconnects,
import progress, open contracts, session P&L and W/L.

## Tests and CI

`tests/` uses Node's built-in test runner (no extra dependency).
`tests/helpers.mjs` builds deterministic tick tapes and a fake client.

Suites: `symbols.test.mjs` (61-market catalogue, pip sizes, modes and ladders),
  `marketStore.test.mjs`, `indicators.test.mjs`, `quant.test.mjs`,
`volume.test.mjs`, `studies.test.mjs` (registry → study → series resolution),
`priceAction.test.mjs` (structure, swing labels, FVG, confirmed/armed/late, no
look-ahead), `chartView.test.mjs` (windowing plus right-margin clamping),
`contracts.test.mjs` (touch mapping, barrier derivation,
percentage round-trip, proposal), `pendingOrders.test.mjs` (stop/limit geometry
and trigger crossing), `money.test.mjs` (KES/USD display, venue
minimum), `aiFallback.test.mjs` (Gemini → local fallback),
`aiTrader.test.mjs` (confidence/risk gate, barrier side, cooldowns and staleness),
`marketWatch.test.mjs` (setup scoring and ranking),
`terminal.test.mjs` (manual execution state, session bookkeeping,
touch and Multiplier proposals and market-sell closing) and
`connection.test.mjs` (reconnect loop, stream health, `close()` and second-socket
overflow against a stub WebSocket).

## Deployment (Vercel)

`vercel.json` runs `scripts/build-site.sh`, which builds `deriv-replica` and
assembles `public_out/` with the build at the root and `callback.html` alongside
it. The only rewrite sends non-asset paths to `/index.html`; `callback.html` is a
real static file. `vite.config.js` keeps `base: '/'`. The build uses `npm ci`, so
lockfile drift fails loudly. Vite 8 requires Node ≥ 20.19 / 22.12; the version is
pinned in `.nvmrc` and `deriv-replica/package.json` (`engines.node`) — do not
remove those pins. Only `master` produces a Production deployment; branches get
Previews. `node_modules/`, `dist/` and `public_out/` are gitignored.
