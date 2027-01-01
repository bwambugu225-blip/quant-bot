# Institutional Crypto Options Research Engine

Python reference implementation of the sell-only BTC/ETH options model.
The live terminal uses the deterministic JavaScript port in
`deriv-replica/src/platform/crypto/optionsQuant.js`.

## Install

```bash
cd quant
python3 -m pip install -r requirements.txt
```

## Commands

```bash
PYTHONPATH=. python3 -m options_quant.cli backtest
PYTHONPATH=. python3 -m options_quant.cli signal --currency BTC --event-checked
```

The backtest downloads Deribit daily candles and DVOL, selects thresholds on
the first 70% of observations, and writes `results/backtest.json`. It is a
model-replication backtest: option marks are Black-Scholes at DVOL because
Deribit does not provide a free historical option chain.

## Modules

- `greeks.py` — Black-Scholes-Merton, Greeks, IV solver, delta-to-strike.
- `volatility.py` — realized volatility, IV rank/percentile, VRP.
- `chain.py` — Deribit chain parsing, enrichment and expiry summary.
- `structure.py` — credit spreads, cash-secured put, iron condor, payoff, POP, EV.
- `scoring.py` — 8-component sell score and hard filters.
- `risk.py` — sizing, portfolio Greeks, stress grid.
- `signals.py` — the 29-field report.
- `backtest.py` — walk-forward out-of-sample protocol.

The model is analysis-only. It does not execute orders.
