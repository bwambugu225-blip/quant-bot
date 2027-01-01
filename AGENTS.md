# Repository notes

## What this repo is

`deriv-replica/` is now an **options-only** terminal for 42 listed option
markets: BTC and ETH on Deribit, plus CBOE indices, ETFs, commodities, bonds
and large-cap equities. The Deriv broker layer, spot oracle, sniper desk,
multi-chart workspace and all order-entry UI are removed from the app. The app
has one purpose: find a liquid, defined-risk, **sell-only** option trade, or
stand aside.

The terminal has:

- a grouped market selector (crypto, indices, US ETFs, commodities, bonds,
  global ETFs and US equities), live spot, ATM IV, VRP, expiry and feed state;
- a chart with candles/line, 5m/15m/1H/4H/1D, EMA 9/21/50, VWAP, Bollinger
  Bands, volume, RSI, MACD, ATR, zoom/pan, crosshair, trendline, horizontal and
  vertical lines, zone, Fibonacci and measure tools;
- a sell-only decision panel with a 0–100 composite score;
- tabs for the chain, every sell structure, stress/portfolio risk, every past
  model trade and the out-of-sample validation;
- explicit limitations and a macro-event confirmation gate.

Nothing in the app places an order. There is no broker integration, no API key,
no account, no execution path and no guarantee.

## Commands

```bash
npm install
npm run dev       # vite + express on port 3000; set PORT=12000 in the sandbox
npm run build     # emits deriv-replica/dist
npm test          # node --test deriv-replica/tests/*.test.mjs
npm run test:quant
```

Python research engine:

```bash
cd quant
python3 -m pip install -r requirements.txt
PYTHONPATH=. python3 -m unittest discover -s options_quant/tests
PYTHONPATH=. python3 -m options_quant.cli backtest
PYTHONPATH=. python3 -m options_quant.cli signal --currency BTC --event-checked
```

CI runs the Node tests, the production build and the Python quant tests on
Node 20 / Python 3.12.

## Layout

```
deriv-replica/src/
  App.jsx                         renders OptionsTerminal only
  platform/crypto/
    OptionsTerminal.jsx           options-only shell
    CryptoChart.jsx               canvas chart + full drawing/indicator toolbar
    optionsQuant.js               live sell-only model
    dealerFlow.js                 estimated dealer gamma / forced-move map
    optionsMath.js                BSM, greeks, IV, payoff analysis
    optionsProvider.js            Deribit + CBOE chain adapter
    marketCatalog.js              42-market option catalogue
    cboeChain.js                  CBOE OSI parser and chain normalizer
    cryptoCandles.js              OKX / Yahoo candle adapters
    useOptionsTerminal.js         React wiring
    optionsTerminal.css           terminal theme
  lib/                            legacy test-backed modules, not mounted
  platform/pro/                   legacy test-backed Pro modules, not mounted
  platform/pine/                  legacy test-backed Pine runtime, not mounted
  platform/quant/                 legacy test-backed quant tools, not mounted
deriv-replica/server/
  cryptoOptionsRoute.js           Deribit chain + DVOL proxy
  cryptoCandlesRoute.js           OKX candles proxy
  marketOptionsRoute.js           CBOE chain proxy and compactor
  marketCandlesRoute.js           Yahoo candles proxy (1H -> 4H)
api/crypto/
  options.js                      Vercel wrapper
  candles.js                      Vercel wrapper
api/markets/
  options.js                      CBOE Vercel wrapper
  candles.js                      Yahoo Vercel wrapper
quant/options_quant/
  greeks.py                       BSM, greeks, IV solver
  volatility.py                   RV, IV rank/percentile, VRP
  chain.py                        chain parsing and enrichment
  structure.py                    credit structures, payoff, POP, EV
  scoring.py                      weights and hard filters
  risk.py                         sizing, portfolio greeks, stress
  signals.py                      29-field report
  backtest.py                     walk-forward out-of-sample model
  data.py                         Deribit/OKX data adapters
  cli.py                          signal/backtest commands
docs/INSTITUTIONAL_OPTIONS_MODEL.md
```

Legacy modules are retained only because their tests are part of the existing
suite. They are not imported by the app. Do not add a broker path or a buy
signal to the options terminal.

## Data

The browser calls same-origin proxies. The proxies allow-list the catalogue and
the documented intervals; they do not expose arbitrary URLs.

- `/api/crypto/options?currency=BTC|ETH` returns Deribit
  `get_instruments`, `get_book_summary_by_currency` and 1000 daily DVOL rows.
- `/api/crypto/candles?currency=BTC|ETH&bar=1H&limit=300` returns OKX public
  candles and falls back to Coinbase Exchange candles when OKX is unavailable.
- `/api/markets/options?symbol=SPY|SPX|AAPL|...` fetches the CBOE delayed
  chain, trims it to 0.2–60 days and returns compact rows. The allow-list is
  `marketCatalog.js`; index ids map to CBOE roots such as `SPX -> _SPX`.
- `/api/markets/candles?symbol=SPY&bar=15m&limit=300` returns Yahoo chart
  candles. 4H is aggregated from 1H. The proxy retries the second Yahoo host.

Deribit premiums are quoted in the base coin. `optionsProvider.buildOptionChain`
converts every premium to USD with the exchange's `underlying_price`. The
`dvol` rows are `[ts, open, high, low, close]` in volatility points; the model
normalizes them to decimals before ranking.

CBOE premiums are quoted per share. `cboeChain.js` keeps the quote per share
and tags each row with `multiplier: 100`; `optionsMath.analyzeStrategy` and the
structure builder scale premium, payoff and max loss to one contract. Equity
and index structures are therefore reported per 100-share contract. CBOE IV is
already a decimal fraction and is not divided by 100.

No value is invented. Missing DVOL, missing candles or a short history produces
`null` fields and a visible limitation.

## Sell-only model

`analyzeSellOpportunities` is the live engine. It:

1. Summarizes the chain and picks the 3–14 day expiry with the most open
   interest. In Small-TF mode it picks the nearest listed expiry in the
   0.4–5 day window instead.
2. Computes `RV7` (168 hourly bars), `RV30` (30 daily bars),
   `ExpectedRV = 0.65 RV7 + 0.35 RV30`, `VRP = ATM IV − ExpectedRV`,
   `IV rank/percentile` from DVOL and `ModelVol = 0.75 ExpectedRV + 0.25 IV`.
3. Enriches every option with BSM fair value, intrinsic/extrinsic,
   mispricing, spread, rho and gamma acceleration.
4. Builds only seller structures: bull put credit spread, bear call credit
   spread, iron condor, cash-secured put (when acknowledged) and covered call
   (when acknowledged). Naked calls are never built. Bear put spreads are
   debit structures and are never generated.
5. Scores each structure with the fixed weights:

```
Delta 15% · Gamma 15% · Vega/VRP 20% · Theta 15%
IV rank 10% · Pricing 10% · Liquidity 5% · Structure 10%
```

6. Applies hard filters before the score can matter: DTE 3–45 (0.4–5 in
   Small-TF mode), spread ≤ 25%, OI ≥ 50, volume ≥ 1, short delta ≤ 0.45
   (≤ 0.30 in Small-TF), EV > 0, finite max loss, POP ≥ 60% (55% for an iron
   condor, 65% in Small-TF), cash/covered acknowledgement where required, and
   a non-zero position size under the risk budget. Small-TF also requires a
   forced-move score of at least 55 and a directional dealer bias.
7. Maps score to `STRONG SELL CANDIDATE` (90+), `SELL CANDIDATE` (80+),
   `CONDITIONAL` (70+) or `NO TRADE`. If the macro-event check is unconfirmed,
   a SELL decision is capped at `CONDITIONAL`.
8. Returns the 29-field report plus component scores, stress grid, sizing and
   portfolio Greeks.

The score cannot override a hard filter. A 95-score structure with a 40%
spread is `NO TRADE`.

### Strategy strike rules

- Short legs target `|delta| = 0.25`.
- Long wings target `|delta| = 0.10`.
- All legs share one expiry.
- Cash-secured put max loss is `strike − credit + fees`; collateral is the same.
- Covered call max loss is `spot − credit + fees`; collateral is spot.
- Vertical and condor max loss is `width − credit + fees`.
- Max profit is `credit − fees`; EV and sizing use the net figures.

### Small-TF and dealer flow

`dealerFlow.js` estimates dealer positioning from the listed chain. It sums
Black-Scholes gamma weighted by open interest, with calls positive and puts
negative, then reports:

- estimated net GEX and the largest gamma strikes;
- the cumulative gamma flip, max pain, call wall and put wall;
- a `PIN`, `UP`, `DOWN` or `RANGE` bias and a 0–100 forced-move score;
- a trigger, invalidation and time stop for the nearest listed expiry.

The read is explicitly an estimate: venues do not publish a dealer tape.
The UI labels it "estimated" and the limitations list says a large print can
invalidate the map. For CBOE rows the gamma notional includes the 100-share
contract multiplier.

Small-TF mode uses the selected chart interval for `marketRead` while keeping
the 168 hourly bars for RV7. It defaults to `15m` and the nearest listed expiry
in the 0.4–5 day window (about 3 days on CBOE weekly options). It is designed
for a few setups per day, not for 5-minute options: listed venues do not offer
them. The expiry, gamma-per-1%
move, theta-per-hour, expected horizon move, breakeven distance and time stop
are shown in the Small-TF panel.

### Stress

The risk tab reprices every leg at its **market IV** (not the model IV) under
spot `±1/2/5%`, IV `±5/10` points, one day and one week of decay. The base
repricing is zero P&L by construction. Portfolio Greeks also use each leg's
market IV.

## Python research engine

`quant/` is the reference implementation using NumPy, SciPy and Pandas. It
mirrors the live formulas and adds a walk-forward backtest:

- Deribit daily BTC/ETH closes and DVOL.
- Weekly decision, 30-DTE iron condor when the 20-day trend is flat, otherwise
  a directional bull put or bear call credit spread.
- Thresholds selected on the first 70% of dates and reported on the last 30%.
- Fees `0.03%` of index notional per leg plus `0.10%` premium slippage.
- One position at a time; no look-ahead.

The backtest is a **model replication** (BSM marks at DVOL), not a historical
option-quote replay. Deribit does not provide a free historical option chain.
Results are written to `quant/results/backtest.json` and copied to
`deriv-replica/public/backtest.json` for the Validation tab.

## Tests

Node suites:

- `tests/optionsQuant.test.mjs` — BSM parity/IV, DVOL ranking, market read,
  sell-only structures, hard filters, sizing, stress, full analysis, dealer
  flow and Small-TF expiry selection.
- Existing suites for legacy modules remain green.

Python:

- `quant/options_quant/tests/test_model.py` — parity, IV round trip, delta
  strikes, realized vol, IV rank, VRP, condor max loss, stress, weights, hard
  filters, sizing, backtest metrics.

The TRADES tab reads `public/backtest.json` and flattens every out-of-sample
trade across BTC and ETH. It is the model-replication history, not broker fills.

Run `npm test`, `npm run build` and `npm run test:quant` before pushing.

## Deployment

`vercel.json` runs `scripts/build-site.sh`, builds `deriv-replica` and writes
`public_out/`. `api/crypto/options.js` and `api/crypto/candles.js` are Vercel
wrappers around the same server handlers. Only `master` produces Production.
`node_modules/`, `dist/` and `public_out/` are ignored.

## Limitations

- CBOE quotes are delayed; the crypto chain is live but non-crypto chains can lag.
- CBOE non-crypto coverage is a curated 40-market catalogue, not every listed root.
- DVOL is a 30-day index; contract IV comes from the option mark. Non-crypto
  markets have no DVOL history, so IV rank/percentile stay unavailable.
- Macro-event risk is a manual confirmation, not a live calendar.
- POP and EV are lognormal model estimates, not guarantees.
- Crypto can gap; a defined-risk structure can still lose its full width.
- No model guarantees a tick, a reversal or a profit.
