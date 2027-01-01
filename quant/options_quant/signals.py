"""Signal generation and the 29-field report."""

from __future__ import annotations

from .chain import enrich_quote, parse_chain, summarize
from .scoring import score_structure
from .structure import build_structures
from .volatility import vol_state


def build_signals(
    payload: dict,
    hourly_closes,
    daily_closes,
    dvol_closes,
    market: dict,
    *,
    event_checked: bool = False,
    cash_secured: bool = True,
    covered: bool = False,
    risk_budget: float = 1000.0,
) -> list[dict]:
    now = int(payload.get("ts") or 0)
    chain = parse_chain(payload, now)
    if not chain:
        return []
    spot = max((option.spot for option in chain), key=lambda value: value)
    summary = summarize(chain, spot, now)
    expiry = summary.get("default_expiry")
    row = summary.get("default")
    if not expiry or not row:
        return []
    atm_iv = row["atm_iv"]
    vol = vol_state(hourly_closes, daily_closes, dvol_closes, atm_iv, row.get("skew"), summary.get("term_slope"))
    model_sigma = None
    if vol.expected_rv is not None and atm_iv is not None:
        model_sigma = max(0.12, min(3.0, 0.75 * vol.expected_rv + 0.25 * atm_iv))
    if model_sigma is None:
        return []
    for option in chain:
        if option.expiry == expiry:
            enrich_quote(option, model_sigma)
    structures = build_structures(
        chain, spot, expiry, model_sigma, now,
        cash_secured=cash_secured, covered=covered,
    )
    reports = []
    for structure in structures:
        shorts = []
        for leg in structure.legs:
            if leg.qty >= 0:
                continue
            match = next((option for option in chain if option.name == leg.name), None)
            if match:
                shorts.append(match)
        signal = score_structure(
            structure, shorts, vol, market,
            dte=row["dte"], event_checked=event_checked,
            cash_secured=cash_secured, covered=covered,
        )
        short = shorts[0] if shorts else None
        reports.append({
            "underlying": short.currency if short else "BTC",
            "expiry": expiry,
            "strike": short.strike if short else None,
            "short_strikes": sorted(leg.strike for leg in structure.legs if leg.qty < 0),
            "short_types": sorted({leg.option_type for leg in structure.legs if leg.qty < 0}),
            "option_type": short.option_type if short else None,
            "strategy": structure.label,
            "premium": short.mid if short else None,
            "delta": short.delta if short else None,
            "gamma": short.gamma if short else None,
            "vega": short.vega if short else None,
            "theta": short.theta if short else None,
            "rho": short.rho if short else None,
            "iv_rank": vol.iv_rank,
            "iv_percentile": vol.iv_percentile,
            "historical_volatility": vol.rv30,
            "expected_realized_volatility": vol.expected_rv,
            "volatility_risk_premium": vol.vrp,
            "open_interest": short.open_interest if short else None,
            "volume": short.volume if short else None,
            "bid_ask_spread": short.spread_pct if short else None,
            "theoretical_fair_value": short.fair if short else None,
            "probability_of_profit": structure.pop,
            "expected_value": structure.ev,
            "fees": structure.fees,
            "max_profit": structure.max_profit,
            "max_loss": structure.max_loss,
            "breakeven": list(structure.breakevens),
            "score": signal.score,
            "risk_class": signal.risk_class,
            "reasons_for": signal.reasons_for,
            "reasons_against": signal.reasons_against,
            "decision": signal.decision,
            "hard_filters": signal.hard_filters,
            "components": signal.components,
            "credit": structure.credit,
            "collateral": structure.collateral,
            "model_sigma": model_sigma,
            "atm_iv": atm_iv,
            "dte": row["dte"],
            "risk_budget": risk_budget,
            "limitations": [] if vol.iv_rank is not None else ["DVOL history unavailable: IV rank/percentile are null"],
        })
    reports.sort(key=lambda report: report["score"], reverse=True)
    return reports
