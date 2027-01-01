"""Sell-only option structures, payoff analysis and stress testing."""

from __future__ import annotations

from dataclasses import dataclass
from math import exp, log, sqrt

import numpy as np

from .chain import OptionQuote
from .greeks import DAYS_PER_YEAR, bsm


@dataclass(frozen=True)
class Leg:
    option_type: str
    strike: float
    qty: int
    premium: float
    iv: float
    name: str = ""


@dataclass(frozen=True)
class StructureResult:
    label: str
    kind: str
    legs: tuple[Leg, ...]
    credit: float
    max_profit: float
    max_loss: float
    pop: float
    ev: float
    breakevens: tuple[float, ...]
    payoff: tuple[tuple[float, float], ...]
    return_on_risk: float
    width: float
    collateral: float
    defined_risk: bool
    fees: float = 0.0


def _intrinsic(option_type: str, spot: float, strike: float) -> float:
    return max(0.0, spot - strike) if option_type == "call" else max(0.0, strike - spot)


def payoff(legs: tuple[Leg, ...], terminal: float) -> float:
    return sum(leg.qty * _intrinsic(leg.option_type, terminal, leg.strike) for leg in legs)


def _net_premium(legs: tuple[Leg, ...]) -> float:
    return sum(leg.qty * leg.premium for leg in legs)


def trading_costs(legs: tuple[Leg, ...], spot: float) -> float:
    total = 0.0
    for leg in legs:
        fee = min(0.0003 * spot, 0.125 * leg.premium)
        slippage = 0.001 * leg.premium
        total += abs(leg.qty) * (fee + slippage)
    return total


def analyze(legs: tuple[Leg, ...], S: float, sigma: float, T: float, r: float = 0.0) -> StructureResult | None:
    if not legs or S <= 0 or sigma <= 0 or T <= 0:
        return None
    net = _net_premium(legs)
    credit = -net
    strikes = [leg.strike for leg in legs]
    low = max(1e-6, min(strikes) * 0.01)
    high = max(strikes) * 1.45
    grid = np.linspace(low, high, 3001)
    profits = np.array([payoff(legs, float(st)) - net for st in grid])
    max_profit = float(np.max(profits))
    max_loss = float(np.min(profits))
    if max_profit < -1e-9:
        return None
    # Log-normal terminal distribution at the model volatility.
    sd = sigma * sqrt(T)
    mu = log(S) - 0.5 * sigma * sigma * T
    density = np.exp(-0.5 * ((np.log(grid) - mu) / sd) ** 2) / (grid * sd * sqrt(2 * np.pi))
    mass = density * (grid[1] - grid[0])
    total = float(np.sum(mass))
    if total <= 0:
        return None
    mass = mass / total
    pop = float(np.sum(mass[profits > 0]))
    ev = float(np.sum(profits * mass))
    breakevens = []
    for index in range(1, len(grid)):
        a, b = profits[index - 1], profits[index]
        if abs(a) < 1e-7:
            breakevens.append(float(grid[index - 1]))
        elif a * b < 0:
            ratio = -a / (b - a)
            breakevens.append(float(grid[index - 1] + (grid[index] - grid[index - 1]) * ratio))
    width = max(strikes) - min(strikes)
    collateral = max(0.0, width - credit) if max_loss < 0 else 0.0
    return StructureResult(
        label="",
        kind="",
        legs=legs,
        credit=float(credit),
        max_profit=max_profit,
        max_loss=max_loss,
        pop=pop,
        ev=ev,
        breakevens=tuple(breakevens),
        payoff=tuple((float(st), float(profit)) for st, profit in zip(grid[::8], profits[::8])),
        return_on_risk=float(ev / abs(max_loss)) if max_loss < 0 else 0.0,
        width=float(width),
        collateral=float(collateral),
        defined_risk=max_loss > -1e12,
    )


def _pick(chain: list[OptionQuote], option_type: str, target_delta: float, expiry: int | None = None) -> OptionQuote | None:
    pool = [option for option in chain if option.option_type == option_type and option.expiry == expiry and option.mid > 0]
    if not pool:
        return None
    return min(pool, key=lambda option: abs(option.delta - target_delta))


def build_structures(
    chain: list[OptionQuote],
    spot: float,
    expiry: int,
    model_sigma: float,
    now: int,
    *,
    cash_secured: bool = True,
    covered: bool = False,
    r: float = 0.0,
) -> list[StructureResult]:
    options = [option for option in chain if option.expiry == expiry]
    if not options:
        return []
    T = max((expiry - now) / 86400000.0 / DAYS_PER_YEAR, 1e-8)
    results: list[StructureResult] = []

    def add(label: str, kind: str, legs: list[OptionQuote | None]) -> None:
        if any(leg is None for leg in legs):
            return
        packed = tuple(Leg(leg.option_type, leg.strike, qty, leg.mid, leg.iv, leg.name) for leg, qty in zip(legs, _quantities(legs)))
        result = analyze(packed, spot, model_sigma, T, r)
        if result:
            fees = trading_costs(packed, spot)
            collateral = max(0.0, result.width - result.credit + fees)
            max_loss = result.max_loss - fees
            if kind == "cash_put" and short_put:
                collateral = max(0.0, short_put.strike - result.credit + fees)
                max_loss = -(short_put.strike - result.credit + fees)
            elif kind == "covered_call":
                collateral = spot
                max_loss = -(spot - result.credit + fees)
            ev = result.ev - fees
            max_profit = result.max_profit - fees
            results.append(StructureResult(
                label=label, kind=kind, legs=result.legs, credit=result.credit,
                max_profit=max_profit, max_loss=max_loss, pop=result.pop,
                ev=ev, breakevens=result.breakevens, payoff=result.payoff,
                return_on_risk=ev / abs(max_loss) if max_loss < 0 else 0.0,
                width=result.width, collateral=collateral,
                defined_risk=result.defined_risk, fees=fees,
            ))

    short_put = _pick(options, "put", -0.25, expiry)
    long_put = _pick(options, "put", -0.10, expiry)
    short_call = _pick(options, "call", 0.25, expiry)
    long_call = _pick(options, "call", 0.10, expiry)

    if short_put and long_put and short_put.strike > long_put.strike:
        add("Bull put credit spread", "bull_put", [short_put, long_put])
    if short_call and long_call and short_call.strike < long_call.strike:
        add("Bear call credit spread", "bear_call", [short_call, long_call])
    if short_put and long_put and short_call and long_call:
        add("Iron condor", "iron_condor", [short_put, long_put, short_call, long_call])
    if short_put and cash_secured:
        add("Cash-secured put", "cash_put", [short_put])
    if short_call and covered:
        add("Covered call", "covered_call", [short_call])
    return results


def _quantities(legs: list[OptionQuote | None]) -> list[int]:
    # First leg is the short; the second leg is the protective wing. The
    # four-leg condor is put short, put long, call short, call long.
    return [-1, 1, -1, 1][: len(legs)]


def stress_grid(legs: tuple[Leg, ...], S: float, T: float, sigma: float, r: float = 0.0) -> list[dict]:
    rows = []
    spot_shocks = (-0.05, -0.02, -0.01, 0.01, 0.02, 0.05)
    iv_shocks = (-0.10, -0.05, 0.05, 0.10)
    entry_value = sum(leg.qty * leg.premium for leg in legs)
    for spot_shock in spot_shocks:
        for iv_shock in (0.0, -0.05, 0.05):
            shocked_spot = S * (1 + spot_shock)
            shocked_sigma = max(0.01, sigma + iv_shock)
            value = sum(
                leg.qty * bsm(leg.option_type, shocked_spot, leg.strike, T, max(0.01, (leg.iv or sigma) + iv_shock), r).price
                for leg in legs
            )
            rows.append({
                "spot_shock": spot_shock,
                "iv_shock": iv_shock,
                "pnl": float(value - entry_value),
            })
    for days in (1, 7):
        remaining = max(T - days / DAYS_PER_YEAR, 1e-6)
        value = sum(leg.qty * bsm(leg.option_type, S, leg.strike, remaining, leg.iv or sigma, r).price for leg in legs)
        rows.append({"spot_shock": 0.0, "iv_shock": 0.0, "days": days, "pnl": float(value - entry_value)})
    return rows
