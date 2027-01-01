"""Sell-only composite score, hard filters and final decision."""

from __future__ import annotations

from dataclasses import dataclass, field
from math import log10

import numpy as np

from .chain import OptionQuote
from .structure import StructureResult
from .volatility import VolState

WEIGHTS = {
    "delta": 0.15,
    "gamma": 0.15,
    "vega": 0.20,
    "theta": 0.15,
    "iv": 0.10,
    "pricing": 0.10,
    "liquidity": 0.05,
    "structure": 0.10,
}

DECISION_THRESHOLDS = (
    (90.0, "STRONG SELL CANDIDATE"),
    (80.0, "SELL CANDIDATE"),
    (70.0, "CONDITIONAL"),
)


@dataclass
class Signal:
    decision: str
    score: float
    components: dict
    reasons_for: list[str] = field(default_factory=list)
    reasons_against: list[str] = field(default_factory=list)
    hard_filters: list[str] = field(default_factory=list)
    risk_class: str = "UNQUANTIFIED"
    event_checked: bool = False


def _clip(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _component(value: float, low: float, high: float) -> float:
    if high <= low:
        return 0.0
    return 100.0 * _clip((value - low) / (high - low))


def market_score(market: dict, kind: str) -> tuple[float, list[str]]:
    trend = float(market.get("trend", 0.0) or 0.0)  # -100..100
    rsi = float(market.get("rsi", 50.0) or 50.0)
    range_position = float(market.get("range_position", 0.5) or 0.5)
    reasons = []
    if kind in ("bear_call", "covered_call"):
        score = 50.0 - trend * 0.45 + max(0.0, rsi - 55.0) * 1.2
        reasons.append("Bearish/neutral tape supports call supply")
    elif kind in ("bull_put", "cash_put"):
        score = 50.0 + trend * 0.45 + max(0.0, 55.0 - rsi) * 1.2
        reasons.append("Bullish/neutral tape supports put supply")
    else:
        score = 100.0 - abs(trend) * 0.8 - abs(range_position - 0.5) * 80.0
        reasons.append("Range/compression supports two-sided premium selling")
    return float(np.clip(score, 0.0, 100.0)), reasons


def score_structure(
    result: StructureResult,
    shorts: list[OptionQuote],
    vol: VolState,
    market: dict,
    *,
    dte: float,
    event_checked: bool,
    cash_secured: bool = True,
    covered: bool = False,
    min_oi: float = 50.0,
    max_spread: float = 0.25,
) -> Signal:
    if not shorts:
        return Signal("NO TRADE", 0.0, {}, hard_filters=["No short leg"])

    delta = max(abs(option.delta) for option in shorts)
    gamma_1pct = max(
        (option.gamma * option.spot * 0.01 / option.mid) if option.mid > 0 else 1.0
        for option in shorts
    )
    theta_pct = max(
        (abs(option.theta) / option.mid) if option.mid > 0 else 0.0
        for option in shorts
    )
    mispricing = float(np.mean([option.mispricing_pct for option in shorts]))
    spread = max((option.spread_pct or 0.0) for option in shorts)
    oi = min(option.open_interest for option in shorts)
    volume = min(option.volume for option in shorts)

    delta_score = 100.0 * _clip(1.0 - abs(delta - 0.25) / 0.25)
    gamma_score = 100.0 * _clip(1.0 - gamma_1pct / 0.50)
    vrp = vol.vrp if vol.vrp is not None else -1.0
    vega_score = _component(vrp, 0.0, 0.15)
    theta_score = _component(theta_pct, 0.0, 0.02)
    iv_score = 50.0 * ((vol.iv_rank or 0.0) + (vol.iv_percentile or 0.0))
    pricing_score = _component(mispricing, 0.0, 0.15)
    liquidity_score = 100.0 * (
        0.4 * _clip(log10(max(oi, 0.0) + 1.0) / 3.0)
        + 0.4 * _clip(log10(max(volume, 0.0) + 1.0) / 2.0)
        + 0.2 * _clip(1.0 - spread / max(max_spread, 1e-9))
    )
    structure_score, structure_reasons = market_score(market, result.kind)

    components = {
        "delta": round(delta_score, 2),
        "gamma": round(gamma_score, 2),
        "vega": round(vega_score, 2),
        "theta": round(theta_score, 2),
        "iv": round(iv_score, 2),
        "pricing": round(pricing_score, 2),
        "liquidity": round(liquidity_score, 2),
        "structure": round(structure_score, 2),
    }
    score = sum(WEIGHTS[key] * components[key] for key in WEIGHTS)

    reasons_for = list(structure_reasons)
    reasons_against = []
    if vrp > 0:
        reasons_for.append(f"VRP is +{vrp * 100:.1f} vol points")
    else:
        reasons_against.append(f"VRP is {vrp * 100:.1f} vol points")
    if delta <= 0.35:
        reasons_for.append(f"Short delta is {delta:.2f}, outside the assignment danger zone")
    else:
        reasons_against.append(f"Short delta {delta:.2f} is close to the money")
    if gamma_1pct > 0.25:
        reasons_against.append(f"Gamma consumes {gamma_1pct * 100:.1f}% of premium per 1% spot move")
    if mispricing > 0:
        reasons_for.append(f"Market mid is {mispricing * 100:.1f}% above model fair")
    else:
        reasons_against.append(f"Market mid is {abs(mispricing) * 100:.1f}% below model fair")
    if spread > max_spread:
        reasons_against.append(f"Bid-ask spread {spread * 100:.1f}% is above the {max_spread * 100:.0f}% limit")
    if oi < min_oi:
        reasons_against.append(f"Open interest {oi:.0f} is below {min_oi:.0f}")
    if volume < 1:
        reasons_against.append("No traded volume")
    if dte < 3:
        reasons_against.append("Less than 3 days to expiry: gamma risk")
    if dte > 45:
        reasons_against.append("More than 45 days to expiry: vega risk is less efficient")

    hard_filters = []
    if dte < 3 or dte > 45:
        hard_filters.append("DTE outside 3-45 days")
    if spread > max_spread:
        hard_filters.append("Bid-ask spread too wide")
    if oi < min_oi:
        hard_filters.append("Open interest too thin")
    if volume < 1:
        hard_filters.append("No volume")
    if delta > 0.45:
        hard_filters.append("Short delta above 0.45")
    if result.ev <= 0:
        hard_filters.append("Expected value is not positive")
    if result.max_loss >= 0 or not np.isfinite(result.max_loss):
        hard_filters.append("Maximum loss is not quantified")
    if result.kind == "cash_put" and not cash_secured:
        hard_filters.append("Cash securing not confirmed")
    if result.kind == "covered_call" and not covered:
        hard_filters.append("Call coverage not confirmed")
    pop_gate = 0.55 if result.kind == "iron_condor" else 0.60
    if result.pop < pop_gate:
        hard_filters.append(f"POP below {pop_gate * 100:.0f}%")

    if hard_filters:
        decision = "NO TRADE"
    elif score >= 90:
        decision = "STRONG SELL CANDIDATE"
    elif score >= 80:
        decision = "SELL CANDIDATE"
    elif score >= 70:
        decision = "CONDITIONAL"
    else:
        decision = "NO TRADE"
    if decision in ("STRONG SELL CANDIDATE", "SELL CANDIDATE") and not event_checked:
        decision = "CONDITIONAL"
        reasons_against.append("Macro-event check is unconfirmed; decision capped at CONDITIONAL")

    risk_class = "DEFINED" if result.kind in ("bull_put", "bear_call", "iron_condor") else (
        "CASH-SECURED" if result.kind == "cash_put" else "COVERED"
    )
    return Signal(
        decision=decision,
        score=round(float(score), 1),
        components=components,
        reasons_for=reasons_for,
        reasons_against=reasons_against,
        hard_filters=hard_filters,
        risk_class=risk_class,
        event_checked=event_checked,
    )
