"""Realized volatility, IV rank/percentile and the volatility risk premium."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class VolState:
    rv7: float | None
    rv30: float | None
    expected_rv: float | None
    iv: float | None
    vrp: float | None
    iv_rank: float | None
    iv_percentile: float | None
    iv_observations: int
    skew: float | None
    term_slope: float | None


def realized_volatility(closes, window: int = 168, periods_per_year: float = 24 * 365.0) -> float | None:
    values = np.asarray([float(x) for x in closes if x and float(x) > 0], dtype=float)
    if values.size < max(3, window):
        values = values[-max(3, window):]
    if values.size < 3:
        return None
    returns = np.diff(np.log(values))
    if returns.size < 2:
        return None
    return float(np.std(returns, ddof=1) * np.sqrt(periods_per_year))


def realized_volatility_daily(closes, window: int = 30) -> float | None:
    return realized_volatility(closes, window=window, periods_per_year=365.0)


def iv_rank_percentile(history, current_iv: float | None) -> tuple[float | None, float | None, int]:
    values = np.asarray([float(x) for x in history if x is not None and np.isfinite(x) and x > 0], dtype=float)
    if values.size < 60 or current_iv is None or current_iv <= 0:
        return None, None, int(values.size)
    low = float(np.min(values))
    high = float(np.max(values))
    rank = (current_iv - low) / (high - low) if high > low else None
    percentile = float(np.mean(values < current_iv))
    return (
        None if rank is None else float(np.clip(rank, 0.0, 1.0)),
        float(np.clip(percentile, 0.0, 1.0)),
        int(values.size),
    )


def vol_state(
    hourly_closes,
    daily_closes,
    dvol_closes,
    atm_iv: float | None,
    skew: float | None = None,
    term_slope: float | None = None,
) -> VolState:
    rv7 = realized_volatility(hourly_closes, window=168, periods_per_year=24 * 365.0)
    rv30 = realized_volatility_daily(daily_closes, window=30)
    if rv7 is not None and rv30 is not None:
        expected = 0.65 * rv7 + 0.35 * rv30
    else:
        expected = rv7 if rv7 is not None else rv30
    expected = None if expected is None else float(np.clip(expected, 0.05, 3.0))
    vrp = None if (atm_iv is None or expected is None) else float(atm_iv - expected)
    rank, percentile, observations = iv_rank_percentile(dvol_closes, atm_iv)
    return VolState(rv7, rv30, expected, atm_iv, vrp, rank, percentile, observations, skew, term_slope)


def dvol_frame(rows) -> pd.DataFrame:
    """Convert Deribit DVOL [ts, open, high, low, close] rows to a frame."""
    if not rows:
        return pd.DataFrame(columns=["ts", "open", "high", "low", "close"])
    frame = pd.DataFrame(rows, columns=["ts", "open", "high", "low", "close"])
    frame["ts"] = pd.to_datetime(frame["ts"], unit="ms", utc=True)
    for column in ("open", "high", "low", "close"):
        frame[column] = pd.to_numeric(frame[column], errors="coerce") / 100.0
    return frame.dropna(subset=["close"]).sort_values("ts").reset_index(drop=True)
