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

## Two modes

The app boots into one of two workspaces, persisted in `apex_mode_v1`:

- `charts` — `src/platform/ChartWorkspace.jsx`, the APEX multi-timeframe
  charting desk on the Deriv public feed.
- `crypto` — `src/platform/crypto/CryptoDesk.jsx`, **Crypto Oracle**, a
  read-only dealer-flow model desk for the 30 crypto majors.

The Deriv broker integration has been removed: `src/platform/broker/`,
`BrokerModal.jsx` and `tests/broker.test.mjs` are gone. The `pro/*` modules and
the legacy terminal remain for their tests but are not mounted by either mode;
no UI path places an order. Crypto Oracle is analysis only.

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
    crypto/assets.js     the 30 majors with OKX spot/swap and Coinbase fallbacks
    crypto/provider.js   public REST feed, parsers, caches and Coinbase fallback
    crypto/model.js      ORACLE maths: trend, momentum, vol, dealer, levels, reversal
    crypto/useCryptoDesk.js React wiring, scan cadence and dealer sweep
    crypto/CryptoDesk.jsx  the read-only crypto desk
    crypto/sniper.js     future-strike spot plans and signal replay
    crypto/SniperDesk.jsx sniper card, alerts and replay chart
    crypto/optionsMath.js Black-Scholes, greeks, IV, payoff and POP maths
    crypto/optionsProvider.js Deribit chain parser and USD conversion
    crypto/useOptions.js options chain wiring and expiry selection
    crypto/OptionsDesk.jsx the defined-risk options lab
    crypto/crypto.css    the crypto-only neon theme
```

Legacy modules (`aiEngine`, `aiContext`, `aiTrader`, `localAi`, `marketWatch`,
`pendingOrders`, `studies`, `indicatorRegistry`, `chartView`, `volume`,
`useProposal`) are retained with their tests but are not mounted by either
workspace. The broker UI (`BrokerModal`, `ProModal`, `PineModal`,
`QuantWidget`) and the hooks that wired them to the broker are removed.
`terminal.js` still exposes Multipliers and pending entries for the legacy
tests; `pro/*`, `pine/*` and `quant/*` keep their pure logic and tests only.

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

## Crypto Oracle (`src/platform/crypto/`)

Crypto Oracle is a second workspace, not a chart. It reads the 30 majors and
answers where the market is likely to react, whether the current move is more
likely to continue or mean-revert, and which dealer flow is trapped.

- `assets.js` carries the 30 majors: `BTC ETH BNB SOL XRP ADA DOGE TRX AVAX
  LINK DOT POL LTC BCH XLM ATOM UNI ICP FIL APT ARB OP SUI NEAR INJ TIA SEI
  PEPE SHIB AAVE`. Each row has an OKX spot pair, an OKX perpetual, a Coinbase
  product and a sector/colour.
- `provider.js` reads OKX public REST with no key: `/market/tickers`,
  `/market/candles?bar=1H&limit=200`, `/public/funding-rate`,
  `/public/funding-rate-history`, and the Rubik open-interest,
  long/short-account-ratio and taker-volume statistics. Coinbase Exchange is a
  price-only fallback for tickers and candles. Parsers are exported for tests.
- The Rubik statistics do not send CORS headers, so the browser cannot read
  them directly. `server/cryptoRoute.js` exposes a strict allow-list at
  `/api/crypto/dealer?kind=...&ccy=...&swap=...`; `server.js` mounts it in dev
  and `api/crypto/dealer.js` is the Vercel function. Funding and the
  open-interest snapshot are read directly. The proxy validates `ccy` and
  `swap` so it cannot be used as an open relay.
- `model.js` is deterministic. Trend uses EMA 9/21 geometry and EMA 21 slope
  normalised by ATR. Momentum uses RSI 14 and the MACD histogram / ATR.
  Structure uses the 60-bar range position and confirmed swing breaks.
  Volatility uses ATR 14 percentile over the tape and annualised realised
  volatility. Dealer flow uses funding z-score, open-interest change with the
  24H price change, long/short crowding and taker buy/sell share.
- `buildLevels` merges volume-profile POC/value-area edges, swing highs and
  lows, EMA 21/50/200, round numbers and estimated leverage clusters. The
  output is a reaction map, not a chart.
- The reversal radar is a logistic score over VWAP stretch, RSI exhaustion,
  funding extremes, price/open-interest divergence, rejection wicks and
  volatility compression. It returns a probability, a direction and the
  drivers.
- `buildScenario` chooses long squeeze, short squeeze, compression breakout,
  trend continuation, range fade or wait, with an invalidation price and
  targets from the level map.
- The overall score is `0.28 trend + 0.18 momentum + 0.16 structure + 0.30
  dealer + 0.08 reversal`. Confidence blends conviction, component agreement
  and data quality; grades are A+/A/B/C/D. Bias is long above +12, short below
  -12, otherwise wait.
- `useCryptoDesk` scans the universe with concurrency 3, computes the BTC model
  first for cross-asset beta, then runs a dealer sweep with concurrency 2. Auto
  refresh polls prices every 20s, candles every 5 minutes and the dealer feed
  every 3 minutes. `SYNC` runs a full pass; `DEEP SCAN` re-runs the dealer
  sweep.
- `CryptoDesk.jsx` renders the matrix, the hero verdict, dealer flow,
  volatility, trend/momentum, cross-asset, the effect map, the reversal radar,
  the scenario, the method trace and the top-effect side list. `crypto.css` is
  a crypto-only deep-space theme; it does not follow the chart light/dark
  setting.
- `tests/crypto.test.mjs` covers the catalogue, every parser, the warming
  guard, long/short squeezes, compression, the price-proxy fallback, partial
  dealer data, the volume profile, ranking and breadth, and the statistical
  helpers.

## Options Lab (`src/platform/crypto/options*`)

The crypto workspace defaults to **OPTIONS**; **SPOT** keeps the 30-major
ORACLE desk. The options lab is read-only and covers BTC and ETH, the two
Deribit option chains with real liquidity.

- `optionsProvider.js` fetches `/api/crypto/options?currency=BTC|ETH`.
  `server/cryptoOptionsRoute.js` is the strict allow-list proxy and
  `api/crypto/options.js` is the Vercel function. Deribit quotes premiums in
  the base coin, so the adapter converts every mark to USD with the chain's
  underlying price.
- `optionsMath.js` is deterministic: Black-Scholes price and greeks, bisection
  implied volatility, annualised realised volatility, a lognormal terminal
  distribution, payoff/breakeven/max-profit/max-loss analysis, POP and EV.
- `summarizeChain` groups expiries, finds ATM IV, 25-delta skew, term structure,
  open interest and the default liquid expiry.
- `buildVolatilityStrategies` compares ATM IV with a 7-day realised-vol
  estimate. Model volatility is `75% RV + 25% IV`; the vol-risk premium is
  `IV - model`. Positive VRP above 5 pp is `SELL PREMIUM`; below -5 pp is
  `BUY PREMIUM`; otherwise `STAND ASIDE` and no trade is recommended.
- Structures are always defined-risk: iron condor, long straddle, bull call
  spread and bear put spread. Only the family aligned with the verdict can
  qualify. Short-vol needs POP >= 60%, score >= 65, edge >= 5% and reward/risk
  >= 0.30; long-vol needs POP >= 40%, score >= 60 and edge >= 8%. The desk
  never recommends a directional spread, a naked option or leverage.
- `OptionsDesk.jsx` renders the verdict, the best structure, the strategy board,
  the IV smile, the expiry term structure and the selected chain. `SYNC`
  refreshes; the hook polls every 30s. `tests/options.test.mjs` covers
  put-call parity, greek signs, IV round-trips, realised vol, payoff maths,
  chain summary, Deribit parsing, the vol-regime gates and the proxy
  allow-list.

## APEX Pro all-market scanner

`src/platform/pro/scanner.js` is the all-market scan layer used by the Pro
autotrader. The broker layer it used to call has been removed; the module and
its tests remain as legacy reference and are not mounted:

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
- The former `DerivBroker` proposal dispatcher has been removed with the broker
  layer. The proposal builders in `src/lib/contracts.js` still describe the
  three families for the legacy tests, but no live path sends them.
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
- The former `DerivBroker.placeTouch` retry loop has been removed with the
  broker layer. Touch planning rules in `src/lib/touch.js` are still covered by
  `tests/touch.test.mjs`, but Crypto Oracle and the mounted charts workspace do
  not place contracts.
- The minimum stake is 0.35 in the proposal builder, the manual ticket, the
  Pro ticket and the autotrader.
