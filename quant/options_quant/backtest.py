"""Walk-forward model-replication backtest for the sell-only iron condor."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from math import sqrt
from pathlib import Path

import numpy as np
import pandas as pd

from .data import cached, fetch_candles, fetch_dvol
from .greeks import DAYS_PER_YEAR, bsm, delta_strike

FEE_RATE = 0.0003       # 0.03% of index notional per leg
SLIPPAGE_RATE = 0.0010  # 0.10% of premium per leg


@dataclass
class Trade:
    entry_ts: int
    exit_ts: int
    spot: float
    iv: float
    rv: float
    iv_rank: float
    vrp: float
    credit: float
    max_loss: float
    pnl: float
    return_on_risk: float
    kind: str
    put_short: float
    put_long: float
    call_short: float
    call_long: float


def _frame(currency: str) -> pd.DataFrame:
    candles = cached(f"{currency}_daily_1000.json", lambda: fetch_candles(currency, 1000))
    dvol = cached(f"{currency}_dvol_1000.json", lambda: fetch_dvol(currency, 1000))
    price = pd.DataFrame(candles).rename(columns={"o": "open", "h": "high", "l": "low", "c": "close", "v": "volume"})
    price["date"] = pd.to_datetime(price["t"], unit="ms", utc=True).dt.floor("D")
    price = price.drop_duplicates("date").set_index("date").sort_index()
    vol = pd.DataFrame(dvol, columns=["ts", "open", "high", "low", "close"])
    vol["date"] = pd.to_datetime(vol["ts"], unit="ms", utc=True).dt.floor("D")
    vol = vol.drop_duplicates("date").set_index("date").sort_index()
    frame = pd.DataFrame(index=price.index.union(vol.index)).sort_index()
    frame["close"] = price["close"].reindex(frame.index).ffill()
    frame["iv"] = vol["close"].reindex(frame.index).ffill() / 100.0
    frame = frame.dropna()
    frame["ret"] = np.log(frame["close"]).diff()
    frame["rv20"] = frame["ret"].rolling(20).std() * sqrt(365.0)
    frame["iv_rank"] = frame["iv"].rolling(252, min_periods=60).apply(
        lambda values: (values[-1] - values.min()) / (values.max() - values.min()) if values.max() > values.min() else 0.5,
        raw=True,
    )
    frame["vrp"] = frame["iv"] - frame["rv20"]
    return frame.dropna()


def _trade(frame: pd.DataFrame, index: int) -> Trade | None:
    spot = float(frame["close"].iloc[index])
    iv = float(frame["iv"].iloc[index])
    rv = float(frame["rv20"].iloc[index])
    rank = float(frame["iv_rank"].iloc[index])
    vrp = float(frame["vrp"].iloc[index])
    T = 30.0 / DAYS_PER_YEAR
    trend20 = float(frame["close"].iloc[index] / frame["close"].iloc[index - 20] - 1.0)
    put_short = delta_strike(spot, T, iv, 0.25, "put")
    put_long = delta_strike(spot, T, iv, 0.10, "put")
    call_short = delta_strike(spot, T, iv, 0.25, "call")
    call_long = delta_strike(spot, T, iv, 0.10, "call")
    put_credit = bsm("put", spot, put_short, T, iv).price - bsm("put", spot, put_long, T, iv).price
    call_credit = bsm("call", spot, call_short, T, iv).price - bsm("call", spot, call_long, T, iv).price
    if abs(trend20) < 0.06:
        kind = "iron_condor"
        credit = put_credit + call_credit
        width = max(put_short - put_long, call_long - call_short)
        legs = 4
    elif trend20 > 0:
        kind = "bull_put"
        credit = put_credit
        width = put_short - put_long
        legs = 2
    else:
        kind = "bear_call"
        credit = call_credit
        width = call_long - call_short
        legs = 2
    max_loss = width - credit
    if credit <= 0 or max_loss <= 0:
        return None
    exit_index = min(index + 30, len(frame) - 1)
    terminal = float(frame["close"].iloc[exit_index])
    if kind == "iron_condor":
        payoff = (
            -max(0.0, put_short - terminal)
            + max(0.0, put_long - terminal)
            - max(0.0, terminal - call_short)
            + max(0.0, terminal - call_long)
        )
    elif kind == "bull_put":
        payoff = -max(0.0, put_short - terminal) + max(0.0, put_long - terminal)
    else:
        payoff = -max(0.0, terminal - call_short) + max(0.0, terminal - call_long)
    fees = FEE_RATE * spot * legs + SLIPPAGE_RATE * abs(credit)
    pnl = credit + payoff - fees
    return Trade(
        entry_ts=int(frame.index[index].timestamp() * 1000),
        exit_ts=int(frame.index[exit_index].timestamp() * 1000),
        spot=spot,
        iv=iv,
        rv=rv,
        iv_rank=rank,
        vrp=vrp,
        credit=float(credit),
        max_loss=float(max_loss),
        pnl=float(pnl),
        return_on_risk=float(pnl / max_loss),
        kind=kind,
        put_short=float(put_short),
        put_long=float(put_long),
        call_short=float(call_short),
        call_long=float(call_long),
    )


def run_trades(frame: pd.DataFrame, iv_rank_min: float, vrp_min: float, start: int, end: int) -> list[Trade]:
    trades: list[Trade] = []
    index = max(start, 252)
    while index < end - 31:
        if frame["iv_rank"].iloc[index] >= iv_rank_min and frame["vrp"].iloc[index] >= vrp_min:
            trade = _trade(frame, index)
            if trade:
                trades.append(trade)
                index = min(index + 30, len(frame) - 1)
                continue
        index += 7
    return trades


def metrics(trades: list[Trade]) -> dict:
    if not trades:
        return {"trades": 0, "win_rate": None, "avg_pnl": None, "profit_factor": None, "sharpe": None, "max_drawdown": None, "total_pnl": 0.0}
    pnl = np.array([trade.pnl for trade in trades], dtype=float)
    wins = pnl[pnl > 0]
    losses = pnl[pnl < 0]
    equity = np.cumsum(pnl)
    peak = np.maximum.accumulate(np.concatenate([[0.0], equity]))
    drawdown = np.concatenate([[0.0], equity]) - peak
    std = float(np.std(pnl, ddof=1)) if pnl.size > 1 else 0.0
    return {
        "trades": len(trades),
        "win_rate": float(np.mean(pnl > 0)),
        "avg_pnl": float(np.mean(pnl)),
        "profit_factor": float(wins.sum() / abs(losses.sum())) if losses.size and losses.sum() != 0 else None,
        "sharpe": float(np.mean(pnl) / std * sqrt(52)) if std > 0 else None,
        "max_drawdown": float(drawdown.min()),
        "total_pnl": float(pnl.sum()),
        "avg_return_on_risk": float(np.mean([trade.return_on_risk for trade in trades])),
        "worst_trade": float(pnl.min()),
    }


def backtest(currency: str = "BTC") -> dict:
    frame = _frame(currency)
    split = int(len(frame) * 0.7)
    best = None
    for iv_rank_min in (0.25, 0.30, 0.35, 0.40, 0.50):
        for vrp_min in (0.02, 0.03, 0.04):
            train = run_trades(frame, iv_rank_min, vrp_min, 0, split)
            train_metrics = metrics(train)
            if train_metrics["trades"] < 3:
                continue
            score = (train_metrics["sharpe"] or -99) + (train_metrics["total_pnl"] or 0) / 10000
            if best is None or score > best[0]:
                best = (score, iv_rank_min, vrp_min, train_metrics)
    if best is None:
        best = (-99, 0.30, 0.03, metrics(run_trades(frame, 0.30, 0.03, 0, split)))
    _, iv_rank_min, vrp_min, train_metrics = best
    test = run_trades(frame, iv_rank_min, vrp_min, split, len(frame))
    test_metrics = metrics(test)
    equity = []
    running = 0.0
    for trade in test:
        running += trade.pnl
        equity.append({"ts": trade.exit_ts, "pnl": running})
    return {
        "currency": currency,
        "method": "model-replication: DVOL + Black-Scholes, weekly 30-DTE iron condor or directional credit spread",
        "train": {"iv_rank_min": iv_rank_min, "vrp_min": vrp_min, **train_metrics},
        "out_of_sample": test_metrics,
        "trades": [asdict(trade) for trade in test],
        "equity": equity,
        "observations": int(len(frame)),
        "split_index": split,
        "limitations": [
            "Deribit does not provide a free historical option chain; marks are Black-Scholes at DVOL.",
            "Fees are 0.03% of index notional per leg plus 0.10% premium slippage.",
            "One position at a time; no overlapping trades.",
        ],
    }


def write_results(path: Path | None = None) -> dict:
    result = {"BTC": backtest("BTC"), "ETH": backtest("ETH")}
    target = path or Path(__file__).resolve().parent.parent / "results" / "backtest.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(result, indent=2))
    return result
