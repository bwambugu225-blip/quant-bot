"""Option-chain parsing, enrichment and summary statistics."""

from __future__ import annotations

from dataclasses import dataclass, field
from math import exp

import numpy as np

from .greeks import DAYS_PER_YEAR, bsm


@dataclass
class OptionQuote:
    name: str
    currency: str
    expiry: int
    strike: float
    option_type: str
    spot: float
    mid: float
    bid: float
    ask: float
    iv: float
    open_interest: float
    volume: float
    dte: float
    delta: float = 0.0
    gamma: float = 0.0
    vega: float = 0.0
    theta: float = 0.0
    rho: float = 0.0
    fair: float = 0.0
    intrinsic: float = 0.0
    extrinsic: float = 0.0
    mispricing_pct: float = 0.0
    spread_pct: float | None = None
    delta_to_premium: float | None = None
    gamma_to_premium: float | None = None
    vega_to_premium: float | None = None
    theta_to_premium: float | None = None
    gamma_acceleration: float | None = None
    meta: dict = field(default_factory=dict)


def enrich_quote(quote: OptionQuote, model_sigma: float, r: float = 0.0, q: float = 0.0) -> OptionQuote:
    T = max(quote.dte / DAYS_PER_YEAR, 1e-8)
    g = bsm(quote.option_type, quote.spot, quote.strike, T, quote.iv, r, q)
    fair = bsm(quote.option_type, quote.spot, quote.strike, T, model_sigma, r, q).price
    intrinsic = max(0.0, quote.spot - quote.strike) if quote.option_type == "call" else max(0.0, quote.strike - quote.spot)
    up = bsm(quote.option_type, quote.spot * 1.01, quote.strike, T, quote.iv, r, q).gamma
    down = bsm(quote.option_type, quote.spot * 0.99, quote.strike, T, quote.iv, r, q).gamma
    quote.delta = g.delta
    quote.gamma = g.gamma
    quote.vega = g.vega
    quote.theta = g.theta
    quote.rho = g.rho
    quote.fair = float(fair)
    quote.intrinsic = float(intrinsic)
    quote.extrinsic = float(max(0.0, quote.mid - intrinsic))
    quote.mispricing_pct = float((quote.mid - fair) / fair) if fair > 1e-9 else 0.0
    quote.spread_pct = float((quote.ask - quote.bid) / quote.mid) if quote.mid > 0 else None
    quote.delta_to_premium = float(abs(g.delta) / quote.mid) if quote.mid > 0 else None
    quote.gamma_to_premium = float(g.gamma / quote.mid) if quote.mid > 0 else None
    quote.vega_to_premium = float(g.vega / quote.mid) if quote.mid > 0 else None
    quote.theta_to_premium = float(abs(g.theta) / quote.mid) if quote.mid > 0 else None
    quote.gamma_acceleration = float(up - down)
    return quote


def parse_chain(payload: dict, now: int) -> list[OptionQuote]:
    instruments = {row.get("instrument_name"): row for row in payload.get("instruments", [])}
    out: list[OptionQuote] = []
    for row in payload.get("books", []):
        inst = instruments.get(row.get("instrument_name"))
        if not inst:
            continue
        spot = float(row.get("underlying_price") or 0)
        mid_coin = float(row.get("mid_price") or row.get("mark_price") or 0)
        if spot <= 0 or mid_coin <= 0:
            continue
        expiry = int(inst.get("expiration_timestamp") or 0)
        dte = (expiry - now) / 86400000.0
        if dte <= 0:
            continue
        bid = float(row.get("bid_price") or mid_coin) * spot
        ask = float(row.get("ask_price") or mid_coin) * spot
        mid = (bid + ask) / 2.0
        iv = float(row.get("mark_iv") or 0) / 100.0
        if iv <= 0 or iv > 5:
            continue
        out.append(OptionQuote(
            name=inst.get("instrument_name", ""),
            currency=inst.get("base_currency") or "BTC",
            expiry=expiry,
            strike=float(inst.get("strike") or 0),
            option_type="put" if inst.get("option_type") == "put" else "call",
            spot=spot,
            mid=mid,
            bid=bid,
            ask=ask,
            iv=iv,
            open_interest=float(row.get("open_interest") or 0),
            volume=float(row.get("volume") or 0),
            dte=dte,
        ))
    return out


def summarize(chain: list[OptionQuote], spot: float, now: int) -> dict:
    groups: dict[int, list[OptionQuote]] = {}
    for option in chain:
        if option.expiry > now and option.mid > 0 and option.iv > 0:
            groups.setdefault(option.expiry, []).append(option)
    expiries = []
    for expiry, options in groups.items():
        dte = (expiry - now) / 86400000.0
        if dte < 0.4:
            continue
        strikes = sorted({option.strike for option in options})
        atm_strike = min(strikes, key=lambda strike: abs(strike - spot))
        atm = [option for option in options if option.strike == atm_strike]
        atm_iv = float(np.mean([option.iv for option in atm])) if atm else float(np.mean([option.iv for option in options]))
        puts = [option for option in options if option.option_type == "put"]
        calls = [option for option in options if option.option_type == "call"]
        put25 = min(puts, key=lambda option: abs(option.delta + 0.25)) if puts else None
        call25 = min(calls, key=lambda option: abs(option.delta - 0.25)) if calls else None
        expiries.append({
            "expiry": expiry,
            "dte": dte,
            "atm_strike": atm_strike,
            "atm_iv": atm_iv,
            "skew": (put25.iv - call25.iv) if put25 and call25 else None,
            "open_interest": sum(option.open_interest for option in options),
            "call_oi": sum(option.open_interest for option in calls),
            "put_oi": sum(option.open_interest for option in puts),
            "expected_move": spot * atm_iv * np.sqrt(max(dte, 0) / DAYS_PER_YEAR),
            "strikes": len(strikes),
        })
    expiries.sort(key=lambda row: row["dte"])
    liquid = [row for row in expiries if 2 <= row["dte"] <= 60]
    default = next((row for row in liquid if 3 <= row["dte"] <= 14), None)
    if default is None and liquid:
        default = max(liquid, key=lambda row: row["open_interest"])
    default = default or (expiries[0] if expiries else None)
    term = [{"dte": row["dte"], "iv": row["atm_iv"], "expiry": row["expiry"]} for row in expiries]
    term_slope = None
    if len(term) >= 2:
        near = min(term, key=lambda row: row["dte"])
        far = max(term, key=lambda row: row["dte"])
        term_slope = far["iv"] - near["iv"]
    return {
        "expiries": expiries,
        "term": term,
        "default_expiry": default["expiry"] if default else None,
        "default": default,
        "atm_iv": default["atm_iv"] if default else None,
        "skew": default["skew"] if default else None,
        "term_slope": term_slope,
    }


def expected_move(spot: float, sigma: float, T: float) -> float:
    return float(spot * sigma * np.sqrt(max(T, 0.0)))


def forward_price(spot: float, T: float, r: float = 0.0, q: float = 0.0) -> float:
    return float(spot * exp((r - q) * T))
