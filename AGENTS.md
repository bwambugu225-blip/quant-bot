# Repository notes

## What this repo contains

**SYNTH DESK — PULSE edition** in `deriv-replica/`: a deliberately minimal
terminal for Deriv synthetic digit markets. It does three things:

- **Rise / Fall** (`CALL` / `PUT`) on a tick duration.
- **Over / Under** (`DIGITOVER` / `DIGITUNDER`) on the last digit, offered only
  on **over 2/3/4** and **under 6/7/8**, and **always settled on exactly one
  tick**. There is no digit tick selector.
- **Touch / No Touch** (`ONETOUCH` / `NOTOUCH`) with a percentage barrier and an
  expiry chosen in **seconds or minutes**.
- **Multipliers** (`MULTUP` / `MULTDOWN`) with no expiry, a venue multiplier and
  explicit stop and target limit orders. They are offered on non-volatility
  markets only; the synthetic `R_*` / `1HZ*` indices stay on Touch and Rise/Fall.

The chart is always **15-tick bars**. One confluence engine, **PULSE**, scores
trend, momentum and market structure, reads the digit distribution and proposes
a plan for each family. An opt-in **adaptive autopilot defaults to Touch / No Touch**: it sizes each
contract against a risk budget, calibrates the barrier from volatility and
picks the shortest venue-valid expiry automatically. Rise/Fall and Multipliers
remain available as explicit modes, with their own risk lanes. **Smart SMC** adds order blocks, fair-value gaps, liquidity
pools, premium/discount location and CHoCH/BOS events to the analysis. There is
no AI chat, no watchlist, no strategy builder and no backtester in the UI.

PULSE is a statistical filter, not a forecast. Nothing in the app guarantees a
tick; the footer says so and the copy should keep saying so.

## deriv-replica

```bash
cd deriv-replica
npm install
npm run dev       # vite dev server on port 3000 (set PORT=12000 in the sandbox)
npm run build     # emits ./dist
npm run preview   # serve built output
npm test          # node --test tests/*.test.mjs
```

Root workspace scripts (`npm test`, `npm run build`, `npm run dev`) proxy to the
`deriv-replica` workspace. Dependencies are `react` + `react-dom` (app) and
`@vitejs/plugin-react` + `vite` (dev); `express` is the root server dependency.
Verification order: `npm test`, then `npm run build`, then serve and drive the
live feed in a browser.

### Layout

```
src/
  main.jsx              boot; completes OAuth PKCE on the /callback route
  App.jsx               shell: header, 15-tick chart, trade desk, footer
  components/
    Chart.jsx           SVG 15-tick candles, PULSE card, digit rail, barrier
    TradeDesk.jsx       autopilot panel, PULSE detail, stake, tabs, book
    AutopilotPanel.jsx  ARM/DISARM, risk controls, learning, mistakes
    Modals.jsx          Modal, LoginModal, Logs
  lib/
    digits.js           last digit, frequency stats, over/under signal
    signalEngine.js     PULSE confluence engine
    autopilot.js        Touch-only gate, controller, mistake learning
    useAutopilot.js     React wiring for the autopilot controller
    touch.js            touch probability, barrier calibration, auto expiry
    contracts.js        proposal builders for all three families
    terminal.js         market store + trade lifecycle
    derivClient.js      public market socket + authenticated trading socket
    marketStore.js      tick import, time candles, tick bars (incl. 15t)
    oauth.js            Authorization Code + PKCE
    useTerminal.js      React wiring for terminal/client
    usePayout.js        live payout quotes
    format.js           USD/KES display and stake helpers
    symbols.js          61-market catalogue (the desk filters to 12)
    priceAction.js      structure/FVG/trigger reads used by PULSE
    smc.js              Smart Money Concepts read: order blocks, FVGs, liquidity
    indicators.js       indicator series library used by PULSE
  platform/
    pro/decision.js     Pro insight, candidate ladder and risk gate
    pro/risefall.js     Rise/Fall candidate builder
    pro/multiplier.js   Multiplier candidate builder (non-vol markets only)
    pro/scanner.js      all-market scan and venue quote gate
    pro/autotrader.js   guarded three-family controller
```

Legacy modules (`aiEngine`, `aiContext`, `aiTrader`, `localAi`, `marketWatch`,
`pendingOrders`, `studies`, `indicatorRegistry`, `chartView`, `volume`,
`useProposal`) are retained with their tests but are not mounted by the PULSE
UI. `terminal.js` still exposes Multipliers and pending entries for those tests.

## Markets

`symbols.js` carries 61 markets. The desk only lists `DIGIT_MARKETS` from
`digits.js` — the 12 synthetic markets that publish digit contracts:

`R_10 R_25 R_50 R_75 R_100 1HZ10V 1HZ15V 1HZ25V 1HZ30V 1HZ50V 1HZ75V 1HZ100V`.

`terminal._subscribeMarkets()` subscribes **only those 12**, and `restoreDesk()`
falls back to `R_75` if a persisted symbol is outside them. Subscribing the full
catalogue trips Deriv's `ticks_history` rate limit ("You have reached the rate
limit for ticks_history") and leaves the selected market empty.

Precision comes from `decimalsFor(sym)`; the last digit is the final decimal at
that precision.

## Data: 10,000 ticks → 15-tick bars

- `derivClient.connectMarket()` opens the public market socket; the terminal
  pages in 10,000 ticks per market and streams live ticks after.
- `marketStore` folds the tape into time candles and fixed-tick bars.
  `TICK_BAR_SIZES` includes **15** and `DESK_TICK_SIZE = 15` is the chart source.
- `tickBars(sym, 15)` returns a fresh array with the last bar cloned, so React
  re-renders on every tick.
- The chart shows the last 96 bars and follows the live edge.

## PULSE (`signalEngine.js`)

`computePulse({ candles, prices, pip })` requires 60 bars. Components:

- **trend** — EMA 9 vs EMA 21 plus EMA 21 slope, normalised by ATR.
- **momentum** — RSI 14 centred at 50 plus MACD histogram / ATR.
- **structure** — `analyzePriceAction` bias weighted by quality and state
  (`confirmed` > `armed` > `wait`).

Weights are `0.45 / 0.30 / 0.25`; the score is −100…+100. Confidence blends the
score magnitude with component agreement. Bias is `bullish` above +12, `bearish`
below −12, otherwise `neutral`. Volatility (ATR vs its 120-bar median) is
classified as `expansion`, `normal` or `compression`.

Outputs: `riseFall` (`side`, `ok`, `confidence`), `touch` (`side`, `direction`,
`pct`, `expiry`, `confidence`) and `digit` (the `digitSignal` result). The engine
refuses a Rise/Fall direction when the components disagree. Touch requires a
confirmed or armed structure; otherwise the plan is No Touch. No Touch barriers
are clamped to at least 0.5% from spot. The autopilot ignores PULSE's suggested
expiry and re-plans the barrier and duration in `touch.js`.

## Digits (`digits.js`)

- `lastDigit(price, pip)` reads the final decimal at pip precision.
- `digitStats(prices, pip, window)` returns counts, percentages, entropy,
  chi-square, streaks, hot/cold digits, and the hit rate/base rate/z-score for
  every offered over/under contract.
- Base rates: OVER d wins on d+1…9 → `(9−d)/10`; UNDER d wins on 0…d−1 → `d/10`.
- `digitSignal` recommends the candidate with the highest binomial z-score once
  there are at least 60 ticks, and only stars it if the most recent 30% of the
  window also beats the contract's base rate. The desk shows both rates.
- `breakeven` and `expectedValue` turn a live payout quote into a usable edge
  reading. A 1.40× quote needs a 71.4% hit rate to break even.

## Contracts and execution

`contracts.js` builds:

- `buildRiseFallProposal({ side, stake, ticks, symbol, currency })` → `CALL` /
  `PUT`, `duration_unit: 't'`, 1–10 ticks.
- `buildDigitProposal({ side, digit, stake, ticks, symbol, currency })` →
  `DIGITOVER` / `DIGITUNDER`, `barrier` is the threshold digit, 5–10 ticks.
- `buildTouchProposal({ side, barrier, stake, duration, unit, symbol, currency })`
  → `ONETOUCH` / `NOTOUCH`, percentage-derived barrier, `duration_unit` in
  `s` / `m` / `h` / `d`. The autopilot normally passes a seconds or minutes
  expiry from `touch.js`.

`terminal.placeRiseFall`, `terminal.placeDigit` and `terminal.placeTouch` guard
authentication and in-flight proposals, set `lastOrder`, and send the proposal.
The existing proposal → buy → `proposal_open_contract` path settles all three
families; positions keep `kind` (`risefall` / `digit` / `touch`), the digit and
the tick duration.

Payout previews use the public gateway in **USD** (`usePayout`). Orders use the
account currency; the desk converts the USD stake with `convert(stake, 'USD',
accountCurrency)` before sending.

## UI

`App.jsx` is the shell: brand, market select, live quote, feed state, account;
the 15-tick chart; and the trade desk. `TradeDesk.jsx` shows PULSE detail, a
stake field, the three family tabs, quote buttons (one-click execution), the
Touch barrier controls, and the open/settled book. The Over/Under tab shows a
fixed `1 TICK` badge instead of a tick selector. `AutopilotPanel.jsx` shows a
single Touch lane with its trade count, W/L, P&L and state (`READY` /
`LEARNING` / `OPEN` / `HALTED`), plus the auto expiry and seconds-vs-minutes
results. The digit rail under the
chart shows the last 42 digits, the current digit and a 10-bin histogram; chips
turn green/red against the active digit contract.

`Chart.jsx` draws candles, EMA 9/21, the last-price tag and a draggable Touch
barrier. `chart__plot` is measured separately from the digit rail so pointer
coordinates and SVG geometry agree. The barrier is only drawn on the Touch tab;
the digit rule only colours the rail on the Over/Under tab.

`styles.css` is a deep-space glass theme: page `#04050a`, glass panels with
`backdrop-filter`, neon up `#3dffb0`, down `#ff4d7d`, over `#38f5ff`, under
`#b06bff`, signal `#d8ff4f`. Space Grotesk display type, JetBrains Mono numbers.
Neon is reserved for live state.

## Tests and CI

`tests/` uses Node's built-in runner. PULSE-specific suites:

- `digits.test.mjs` — last-digit precision, counts, over/under hit rules, z-score,
  recommendations, payout maths.
- `signalEngine.test.mjs` — warming-up guard, uptrend/downtrend/flat bias,
  Rise/Fall routing, Touch direction, digit integration.
- `smc.test.mjs` — Smart SMC order blocks, warm-up guard, venue Rise/Fall and
  multiplier rules, explicit Pro modes, autotrader dispatch and broker proposals.
- `digitTrades.test.mjs` — proposal builders and terminal execution/settlement
  for Rise/Fall and Over/Under, including the fixed one-tick digit duration.
- `touch.test.mjs` — normal helpers, expiry conversion, `contracts_for` parsing,
  the volatility model, the reflection probability and the barrier/expiry
  planner.
- `autopilot.test.mjs` — Touch-only candidates, automatic seconds/minutes
  expiry, venue bounds, every risk gate, win/loss learning, the duration floor,
  cooldown/halt behaviour and controller round-trips.

Existing suites remain green: `symbols`, `marketStore`, `indicators`, `quant`,
`volume`, `studies`, `priceAction`, `chartView`, `contracts`, `pendingOrders`,
`money`, `aiFallback`, `aiTrader`, `marketWatch`, `terminal`, `connection`.

CI (`.github/workflows/ci.yml`) runs `npm test --workspace=deriv-replica` and
`npm run build --workspace=deriv-replica` on Node 20. Run both before pushing.

## Demo / real account switching

`derivClient.js` now selects a **demo** account by default. The choice is
persisted in `deriv_account_type`; `pickAccount(accounts, preferred)` and
`isDemoAccount()` are pure helpers used by both the REST and WebSocket auth
paths. `switchAccount(id)` re-issues the OTP trading socket for another account
covered by the same token, and `switchAccountType('demo' | 'real')` is the
header's account-class control. The header shows a `DEMO` / `REAL` segmented
switch, the account balance and the active class. Switching to real opens an
in-app confirmation modal; switching accounts disarms the autopilot.

## Adaptive autopilot

`autopilot.js` is the autonomous layer. It is deliberately deterministic and
split into a pure decision/learning half and a controller. It trades **Touch /
No Touch only**; Rise/Fall and Over/Under remain manual tabs.

- `touch.js` turns the PULSE ATR into a per-second volatility and models the
  probability of reaching the barrier before expiry with the reflection
  principle, `P(touch) = 2·(1 − Φ(d / (σ√T)))`. A Touch contract only needs a
  touch, so the running maximum is the right statistic.
- `candidatesForMarket()` builds one Touch or No Touch candidate per market.
  The barrier is calibrated at the regime's horizon (expansion 45s, normal 4m,
  compression 15m) to a target win probability (65% Touch, 80% No Touch). The
  expiry scan then takes the shortest rung of the seconds/minutes ladder that
  keeps the modelled probability in the 55–85% band and the EV above the gate.
  The ladder is `15s, 30s, 45s, 1m, 2m, 3m, 5m, 10m, 15m, 30m, 1h`, narrowed by
  the venue's `contracts_for` duration range and by any learned floor.
- The autopilot is **A+ only**: an A/A+ PULSE grade, 74%+ Touch confidence and
  78%+ PULSE confidence. Touch also needs a confirmed structure with quality
  ≥ 60 (≥ 70 in expansion) and normal or expanding volatility; No Touch needs
  compression or a late structure. The duration is always chosen automatically.
- `autopilotDecision()` is the risk gate: armed, logged in, live socket and
  feed, one open contract, no in-flight proposal, session/daily loss caps,
  consecutive-loss halt, profit target, cooldown, confidence threshold and
  positive EV. Defaults are deliberately conservative: 72% confidence, 4%
  minimum edge, 12 trades, 2-loss halt, 6 USD session loss, 12 USD daily loss,
  45s cooldown, 1 USD stake ceiling and a 15s–30m expiry window. Real mode
  tightens to 82%, 8% edge, 6 trades, 0.5 USD stake, 3 USD session loss, 6 USD
  daily loss, 90s cooldown and a 15s–15m expiry window.
- `applyTradeResult()` learns from each settlement. It updates the Touch weight,
  per-strategy and per-market weights, raises the confidence gate after a loss
  and lowers it after a win, halves the stake factor after losses, puts a losing
  strategy/market on cooldown after two losses, tracks seconds-vs-minutes
  results, records a plain-language mistake (`late entry`, `short expiry`,
  `expansion whipsaw`, `thin touch edge`, `thin confidence`, `thin EV`) and
  halts on the configured loss/streak limits. Two losses on the seconds rungs
  move that symbol to the minute rungs.
- A venue rejection is not a loss. `terminal` emits `proposal-error`; the
  controller rolls back the trade counters and, when the message mentions
  duration/expiry, raises that symbol's expiry floor to the next ladder rung.
  A barrier rejection widens that symbol's minimum barrier distance instead.
  Other rejections cool the strategy for two minutes. The next scan then
  proposes a valid plan.
  The venue quote is authoritative: `terminal` compares the real payout multiple
  with the model probability and skips the buy when the quoted EV is below the
  gate, cooling only that market. The real multiple is stored on the order and
  fed into learning.
- `Autopilot` scans all twelve digit markets on each tick batch (default every
  6s), places at most one Touch contract, tags it `source: 'autopilot'` and
  learns when the terminal settles it. `useAutopilot` owns one controller; the
  `AutopilotPanel` renders ARM/DISARM, account class, the Touch lane, the auto
  expiry, seconds/minutes results, risk stats, learning weights, mistakes and
  recent decisions.
- Arming is session-only: `synth_autopilot_v1` persists config and learning but
  always loads `enabled: false`. Real-money arming requires the explicit
  checkbox plus the account switch confirmation. The controller disarms on any
  account change or logout.

`autopilot.test.mjs` covers the safe defaults, real budget, demo-first account
selection, Touch-only candidates, the seconds/minutes selection, venue bounds,
every risk gate, win/loss learning, the duration floor, cooldown and halt
behaviour, and controller round-trips that place an `ONETOUCH` order, learn from
its settlement, skip a thin quote and recover from a duration rejection.
`touch.test.mjs` covers
the normal helpers, expiry conversion, `contracts_for` parsing, the volatility
model, the reflection probability and the barrier/expiry planner.

## Deployment (Vercel)

`vercel.json` runs `scripts/build-site.sh`, which installs at the workspace root
with `npm ci --include=dev` (Vercel may export `NODE_ENV=production`, which would
otherwise skip Vite), builds `deriv-replica` and assembles `public_out/` with the build at the root and
`callback.html` alongside it.
The HTML carries a dark boot shell and an inline error handler, and `main.jsx` wraps
the app in an error boundary, so a failed bundle or render shows a reload panel
instead of a white page. `vercel.json` uses a CSP `frame-ancestors` allow-list
rather than `X-Frame-Options: DENY`, so the desk can be embedded in the workspace
preview. Only `master` produces a Production deployment;
branches get Previews. `node_modules/`, `dist/` and `public_out/` are ignored.
Node is pinned in `.nvmrc` and `deriv-replica/package.json` (`engines.node`);
do not remove those pins.

## APEX Pro all-market scanner

`src/platform/pro/scanner.js` is the all-market scan layer used by the Pro
autotrader:

- `scanUniverse(symbols)` filters to open, non-suspended, unique markets and
  orders synthetic `R_*` markets first, then forex, indices, crypto,
  commodities and other synthetics.
- `scanMarkets({ feed, symbols, timeframeId, count, mode, minConfidence, minEdge, gapMs })`
  reads candles through `feed.getCandles`, runs `analyze`, builds a
  `buildProDecision` per market, ranks actionable rows by confidence then EV,
  and reports `first` (first qualifying market) and `best` (highest ranked).
  `onQualified` fires as soon as an edge appears so the autotrader can take it
  without waiting for the full universe.
- Deriv rate-limits `ticks_history`; the scanner spaces requests
  (`PRO_SCAN_DEFAULTS.gapMs`) and retries rate-limit errors. A full 90+ market
  pass takes roughly a minute. Do not parallelize the requests or remove the
  retry/backoff without checking the live public socket.
- `useProAutotrader` runs the scan whenever the Pro modal is open or the
  autotrader is armed, every 15 seconds (overlapping passes are skipped). The
  scan uses a lower discovery floor than the autotrader's risk gate; the
  autotrader takes the first row that clears its own confidence and EV gates.
- `ProModal` exposes the scan bar, live first-edge list, Decision tab and the
  Autotrade tab. Keep the "first edge" ordering distinct from the "best edge"
  ranking: the autotrader follows scan order, the Insights hero follows rank.


## Trade families (APEX Pro)

`buildProDecision` accepts `mode` = `touch_no_touch`, `auto`, `touch`,
`no_touch`, `risefall` or `multiplier`. `touch_no_touch` is the autotrader
default and adds both Touch and No Touch candidates only. `auto` ranks every
eligible family; the explicit family modes add only that family. Unknown modes
fall back to `touch_no_touch`.

- Rise/Fall uses `riseFallExpiry`: 5 ticks when the venue lists tick contracts,
  otherwise the shortest intraday window, then a day. The proposal is `CALL` or
  `PUT` with `duration` / `duration_unit`.
- Multipliers are excluded for `R_*` and `1HZ*` symbols by
  `isVolatilitySymbol`. `buildMultiplierCandidate` sets the venue multiplier,
  a stop/target distance from ATR, and a risk/reward of at least 1.8.
  `multiplierLimitFromPrices` converts those distances into account-currency
  limit-order amounts before the proposal.
- `DerivBroker._buildProposal` dispatches on `kind`: `touch`, `risefall` or
  `multiplier`. Proposals carry `kind` through buy and settlement, so the
  positions list can show the family and close an open multiplier.
- Multipliers have no binary EV; Pro gates them on confidence, structure and
  risk/reward rather than the binary `ev` floor. Do not coerce `null` EV to
  zero in a comparison or every multiplier row will be skipped.

## Smart SMC (`smc.js`)

`analyzeSmartSMC(candles, { pip, pa })` is a deterministic overlay on the same
price-action swings used by PULSE. It emits:

- `structure` / `event` / `bos` / `choch` from confirmed swing breaks.
- `orderBlocks` (fresh, tested or broken demand/supply zones).
- `fvgs` (open or mitigated fair-value gaps).
- `liquidity` pools and the nearest buy-side / sell-side level.
- `location` (discount / equilibrium / premium inside the dealing range).
- `plan` (`touch`, `no_touch` or `wait`) with an invalidation price.

A bullish plan requires discount or equilibrium; a bearish plan requires
premium or equilibrium. The read is surfaced in the AI analysis tab and as an
optional **Smart SMC** chart overlay (order-block rectangles, open FVGs and
liquidity tags).

## Touch execution rules (APEX Pro)

- Duration units are the ones Deriv actually lists for Touch / No Touch:
  `t` (5–10 ticks), `m`, `h` and `d`. Seconds are not a valid expiry. The
  proposal builder converts a stale `s` request to whole minutes and clamps
  ticks to 5–10; the planner never emits seconds.
- `tradeRulesFromContracts(contracts_for, { tickSeconds })` keeps the tick,
  intraday and daily windows separate. A market that lists only daily Touch
  contracts (for example the OTC indices) must plan in days; a synthetic with
  tick/intraday/daily rows plans in minutes and can fall back to a longer
  intraday expiry.
- `planTouch` derives its ladder from those windows and rejects an expiry
  outside them. The minimum barrier distance is 0.1%; No Touch still requires
  at least 0.5%.
- `scanMarkets` skips markets whose `contracts_for` has no ONETOUCH/NOTOUCH
  rows. It reports them as `skipped` rather than as scan errors, and quotes the
  chosen ticket through the public socket before marking a row as a trade.
  The quoted payout replaces the modelled payout in `decision.ev`; a row that
  fails the quote or the post-quote EV gate is a stand-aside.
- `DerivBroker.placeTouch` carries the spot, direction, barrier percentage and
  the alternative expiry ladder into the order. If Deriv rejects the proposal
  for a duration/expiry blackout it retries the next longer valid expiry; if it
  rejects the barrier or says the contract offers no return, it widens the
  barrier and retries within the same bounded attempt budget. Every terminal
  path calls the order callback so the autotrader can remove a trade that never
  reached the venue.
- The minimum stake is 0.35 in the proposal builder, the manual ticket, the
  Pro ticket and the autotrader.
