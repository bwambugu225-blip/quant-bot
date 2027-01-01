# Institutional Options Quantitative Selling Model

## 1. Scope and non-negotiables

This is a **sell-only** options decision engine for BTC and ETH. It never emits a
buy signal. It is an analytics terminal, not an order router.

Hard rules:

- No fabricated spot, IV, Greeks, open interest or volume.
- No signal without a live chain, a liquid quote and a quantified maximum loss.
- No naked call risk. A short call is either covered or converted into a bear
  call spread.
- No naked put risk without explicit cash collateral. The cash-secured put is
  the only short-put form; its maximum loss is `strike - credit`.
- IV rank alone is never a signal. VRP, gamma, theta, skew, liquidity and
  structure must agree.
- Macro-event risk is an explicit input. If the operator has not confirmed the
  event check, the best possible decision is `CONDITIONAL`.
- Missing data is a visible limitation. It is never replaced by a default that
  looks like market data.

## 2. Data ingestion

| Input | Source | Use |
| --- | --- | --- |
| Crypto spot and OHLCV | OKX public candles, Coinbase fallback | trend, realized volatility, chart |
| Non-crypto OHLCV | Yahoo chart API through the same-origin proxy | trend, realized volatility, chart |
| Crypto option chain | Deribit public `get_instruments` + `get_book_summary_by_currency` | strikes, mids, IV, OI, volume |
| Non-crypto option chain | CBOE delayed quote files through the proxy | strikes, mids, IV, OI, volume |
| DVOL history | Deribit `get_volatility_index_data` | IV rank, IV percentile (crypto only) |
| Rates | 0 for option marks | conservative; disclosed |

Deribit quotes premiums in the base coin. Every premium is converted to USD
using the chain's underlying price before any strategy math. The conversion is
not a quote; it is the exchange's own `underlying_price` mark. CBOE quotes
premiums per share; the model tags those rows with a 100-share multiplier and
reports every structure per contract. CBOE IV is a decimal fraction and is not
divided by 100. Non-crypto markets have no DVOL history, so IV rank and
percentile remain unavailable and are disclosed as a limitation.

## 3. Pricing and Greeks

Black-Scholes-Merton with continuous dividend yield `q` and rate `r`:

```
d1 = (ln(S/K) + (r - q + 0.5 sigma^2) T) / (sigma sqrt(T))
d2 = d1 - sigma sqrt(T)
Call = S e^(-qT) N(d1) - K e^(-rT) N(d2)
Put  = K e^(-rT) N(-d2) - S e^(-qT) N(-d1)
```

Greeks per contract, in USD and per 1% IV / one calendar day:

```
Delta_call = e^(-qT) N(d1)
Delta_put  = -e^(-qT) N(-d1)
Gamma      = e^(-qT) phi(d1) / (S sigma sqrt(T))
Vega       = S e^(-qT) phi(d1) sqrt(T) / 100
Theta      = [-S e^(-qT) phi(d1) sigma / (2 sqrt(T))
              - r K e^(-rT) N(d2) + q S e^(-qT) N(d1)] / 365   (call)
Rho        = K T e^(-rT) N(d2) / 100                         (call)
```

The put theta and rho signs follow the put-call parity identity. The engine
computes every Greek from the same `(S, K, T, sigma, r, q)` tuple; it never
copies a Greek from a different expiry or strike.

### Why each Greek matters for a seller

- **Delta** is a directional exposure and a rough assignment proxy. A short
  option with `|delta|` near 0.5 is close to the money and has a high chance of
  finishing ITM. The sell engine prefers short strikes with `|delta|` in
  `0.15–0.35`, and hard-rejects `|delta| > 0.45`.
- **Gamma** is the convexity the seller is short. Gamma rises sharply near the
  money and near expiry. The engine penalizes gamma-to-premium and rejects
  `DTE < 3` for short premium.
- **Vega** is the seller's long-volatility exposure with a negative sign. A
  seller wants implied volatility above expected realized volatility, so vega
  is scored through VRP, not through raw vega.
- **Theta** is the seller's carry. The engine scores daily theta per dollar of
  premium and compares it with gamma. Positive carry with dangerous gamma is
  not a good trade.
- **Rho** is small for short-dated crypto options. It is calculated, reported,
  and weighted at 0 in the live score. It is retained for completeness and for
  rate-shock stress tests.

## 4. Volatility mathematics

Let `r_i = ln(C_i / C_{i-1})` on closed candles.

```
RV_window = sqrt( sum((r_i - mean(r))^2) / (n - 1) * periods_per_year )
```

- `RV7` uses the last 168 hourly bars.
- `RV30` uses the last 30 daily closes when available.
- `ExpectedRV = 0.65 RV7 + 0.35 RV30`, clamped to `[5%, 300%]`.
- `VRP = ATM_IV - ExpectedRV`.
- `IV rank = (IV_now - min(IV_history)) / (max(IV_history) - min(IV_history))`.
- `IV percentile = share of historical IV observations below IV_now`.
- `25-delta skew = IV_put25 - IV_call25`.
- Term structure is ATM IV by expiry.

The DVOL history is the 30-day forward volatility index. It is used only for
the historical rank/percentile; the contract-level IV comes from the option
mark. If DVOL has fewer than 60 observations, both rank and percentile are
reported as `null` and the score cannot use the IV component.

**Why `0.65/0.35`:** short-dated crypto volatility is persistent. The 7-day
realized measure reacts to the current regime; the 30-day measure anchors it
against a one-week spike. The blend is deliberately simple and transparent, and
it is stress-tested against the pure 7-day and pure 30-day estimates.

## 5. Fair value and mispricing

For every contract:

```
Fair = BSM(S, K, T, r, q, model_sigma)
Intrinsic = max(0, S-K) for calls, max(0, K-S) for puts
Extrinsic = Mid - Intrinsic
Mispricing% = (Mid - Fair) / Fair
```

A seller wants `Mid > Fair`. The pricing component scores positive mispricing,
not absolute richness. A rich option in a high-gamma, illiquid strike is still
a rejection.

## 6. Greeks contribution and normalization

Each component is normalized to `0..100`:

| Component | Weight | Normalization | Reason |
| --- | ---: | --- | --- |
| Delta / directional alignment | 15% | short delta target 0.25; penalty above 0.45 | assignment and tail risk |
| Gamma risk | 15% | `1 - gamma_to_premium / cap`; DTE penalty | convexity is the seller's main danger |
| Vega / VRP | 20% | `VRP / 0.15`, clipped; IV percentile blend | the core source of seller edge |
| Theta efficiency | 15% | daily theta / premium vs 1.0%/day | carry must pay for risk |
| IV rank / percentile | 10% | mean of rank and percentile | regime context, never alone |
| Pricing misvaluation | 10% | `mispricing / 0.15`, clipped | direct overpricing evidence |
| Liquidity / OI | 5% | OI, volume, spread | executability |
| Market structure / momentum | 10% | trend, RSI, range, vol regime | avoids selling into a one-way tape |

```
SELL_SCORE = 0.15 delta + 0.15 gamma + 0.20 vega
           + 0.15 theta + 0.10 iv + 0.10 pricing
           + 0.05 liquidity + 0.10 structure
```

The score cannot override a hard filter. A 95-score contract with a 40% spread
is still `NO TRADE`.

### Decision mapping

| Score | Decision |
| ---: | --- |
| 90–100 | `STRONG SELL CANDIDATE` |
| 80–89 | `SELL CANDIDATE` |
| 70–79 | `CONDITIONAL` |
| 60–69 | `NO TRADE` (weak) |
| < 60 | `NO TRADE` |

`CONDITIONAL` means the math is positive but at least one non-price gate is
unconfirmed: macro event check, thin volume, or a wide but still acceptable
spread. It is not an instruction to trade.

## 7. Strategy classification

The engine builds only seller structures:

1. **Covered call / bear call spread** — a short call must be covered by spot or
   by a higher-strike long call. The bear call spread is the default because it
   has a defined maximum loss.
2. **Cash-secured put** — maximum loss is `K - credit`; the engine reports the
   collateral required and refuses the structure if cash securing is not
   acknowledged.
3. **Bull put credit spread** — short higher-strike put, long lower-strike put.
4. **Iron condor** — short put and short call with long wings on both sides.

`Bear put spread` is a debit structure and is **not** generated as a sell
strategy. The earlier label was corrected: a seller who is bearish uses a bear
call spread, not a bear put spread.

Strike selection:

- Short leg target `|delta| = 0.25–0.30`.
- Long wing target `|delta| = 0.10–0.12`.
- Same expiry for all legs.
- The short strike must be at least `0.35 expected moves` from spot for an iron
  condor and at least `0.25 expected moves` for a single credit spread.

## 8. Risk, sizing and stress

For every structure:

```
Net credit = -sum(qty_i * premium_i)          (positive for a credit)
Max profit = net credit - fees                (credit structures)
Max loss   = width - net credit + fees        (vertical / condor)
POP        = probability terminal price is inside the profitable region
EV         = integral payoff(ST) dP(ST) - fees - slippage
R:R        = max profit / abs(max loss)
```

The terminal distribution is lognormal with the model volatility. The engine
integrates over a grid from `S exp(-6 sigma sqrt(T))` to
`S exp(+6 sigma sqrt(T))`. POP and EV are model estimates, not promises.

Hard risk filters:

- `DTE >= 3` and `DTE <= 45`.
- `spread <= 25%` of mid; `open interest >= 50`; `volume >= 1`.
- `POP >= 60%` for a single short option or credit spread; `>= 55%` for an iron
  condor.
- `EV > 0` after fees and slippage.
- `max loss` finite and reported.
- Macro-event check confirmed for anything above `CONDITIONAL`.

Stress matrix, applied to the chosen structure:

- Spot: `-5%, -2%, -1%, +1%, +2%, +5%`.
- IV: `-10, -5, +5, +10` volatility points.
- Time: one day and one week of decay.
- Combined spot and IV shocks.

Position sizing uses a fixed risk budget:

```
contracts = floor(risk_budget_usd / abs(max_loss_per_contract))
```

The desk caps the result at the available collateral and at a configurable
maximum contract count. It reports portfolio delta, gamma, vega and theta after
the proposed size.

## 9. Signal report

Every evaluated contract returns the 29 fields required by the specification:
underlying, expiry, strike, type, strategy, premium, delta, gamma, vega, theta,
rho, IV rank, IV percentile, historical volatility, expected realized
volatility, VRP, open interest, volume, bid-ask spread, theoretical fair value,
POP, EV, max profit, max loss, breakeven, composite score, risk class, reasons
for and reasons against.

## 10. Backtest and out-of-sample protocol

The Python research engine is the reference implementation. It uses:

- Deribit daily BTC/ETH closes.
- Deribit DVOL daily closes.
- Black-Scholes marks at DVOL, not historical option quotes.

This is a **model-replication backtest**, not a quote-level fill simulation. It
is disclosed because Deribit does not provide a free historical option chain.

Protocol:

1. Sort all observations by timestamp.
2. At each weekly decision point, use only data up to that timestamp.
3. Compute `RV20`, `IV`, `IV rank` and `VRP` from the trailing window.
4. Search a grid of IV-rank floors (`25–50%`) and VRP floors (`2–4` volatility
   points) on the training window, require at least three training trades, and
   select the threshold with the best training Sharpe. The selected model
   currently uses `IV rank >= 25%` / `VRP >= 2 pp` for BTC and
   `IV rank >= 35%` / `VRP >= 2 pp` for ETH.
5. Open a 30-DTE iron condor with 25-delta shorts and 10-delta wings when the
   20-day trend is within ±6%. Otherwise open the matching directional credit
   spread: bull put when the trend is up, bear call when it is down.
6. Charge `0.03%` of index notional per leg plus `0.10%` of premium slippage.
7. Hold for 30 calendar days; settle against the realized close.
8. Never use a future close in the decision or the strike selection.
9. Select thresholds on the first 70% of dates; report only the last 30% as
   out-of-sample.

Metrics: trade count, win rate, average P&L, profit factor, Sharpe (weekly,
annualized), max drawdown, return on risk and tail loss.

## 11. Small-timeframe and dealer-flow mode

The live terminal has an optional **Small TF** mode for a few setups per day.
It uses the selected chart interval (5m, 15m, 1H or 4H) for the structure read
and the nearest listed expiry in the 0.4–5 day window (about 3 days on CBOE
weekly options). Listed venues do not offer 5-minute options, so the model does
not pretend it can.

The mode tightens the gates: expiry ≤ 5 days, short delta ≤ 0.30, gamma
≤ 35% of premium per 1% move, POP ≥ 65%, and a forced-move score ≥ 55 with a
non-`RANGE` dealer bias. Position size is capped at five contracts.

`dealerFlow.js` estimates the dealer gamma map from open interest:

```
Net GEX   = Σ(call gamma × OI) − Σ(put gamma × OI)
Gamma flip = strike where cumulative net GEX crosses zero
Max pain   = strike that minimizes aggregate intrinsic value at expiry
```

It reports the gamma flip, max pain, call wall, put wall, largest gamma
strikes and a `PIN`, `UP`, `DOWN` or `RANGE` bias. The sign convention is
calls positive, puts negative, and the result is labelled an estimate because
the public API does not publish a dealer tape. It is a pressure map, not a
guarantee.

## 12. Limitations

- CBOE quotes are delayed; non-crypto chains can lag the live tape.
- The CBOE coverage is a curated 40-market catalogue, not every listed root.
- DVOL is a 30-day index; it is not the IV of every expiry. Non-crypto markets
  have no DVOL history, so IV rank/percentile stay unavailable.
- Equity and index premiums are reported per 100-share contract.
- The backtest is a model replication, not a historical quote replay.
- Macro-event risk is a manual confirmation, not a live economic calendar.
- The model does not execute orders, hold keys, or assume fills.
- A high POP is not low risk. Gap risk and short-gamma losses remain.

## 12. Why this is not a dashboard

The terminal answers one decision: **is there a quantified, liquid, defined-risk
option-selling trade, and if not, why not?** Every number is either an exchange
observation, a formula output, or an explicit `null` limitation. The score is a
weighted decision function, and the hard filters can veto it.
