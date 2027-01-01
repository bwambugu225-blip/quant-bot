"""Position sizing, portfolio Greeks and stress testing."""

from __future__ import annotations

from dataclasses import dataclass

from .greeks import DAYS_PER_YEAR, bsm
from .structure import Leg, StructureResult


@dataclass(frozen=True)
class Sizing:
    contracts: int
    risk_budget: float
    max_loss_per_contract: float
    total_max_loss: float
    collateral: float
    capped_by_collateral: bool


def size_position(
    result: StructureResult,
    risk_budget: float,
    *,
    available_collateral: float | None = None,
    max_contracts: int = 25,
    contract_multiplier: float = 1.0,
) -> Sizing:
    per_contract = abs(result.max_loss) * contract_multiplier
    by_risk = int(max(0, risk_budget // per_contract)) if per_contract > 0 else 0
    by_collateral = max_contracts
    if available_collateral is not None and result.collateral > 0:
        by_collateral = int(max(0, available_collateral // (result.collateral * contract_multiplier)))
    contracts = max(0, min(max_contracts, by_risk, by_collateral))
    return Sizing(
        contracts=contracts,
        risk_budget=risk_budget,
        max_loss_per_contract=per_contract,
        total_max_loss=contracts * per_contract,
        collateral=contracts * result.collateral * contract_multiplier,
        capped_by_collateral=by_collateral < by_risk,
    )


def portfolio_greeks(legs: tuple[Leg, ...], S: float, T: float, sigma: float, contracts: int = 1, r: float = 0.0) -> dict:
    delta = gamma = vega = theta = rho = 0.0
    for leg in legs:
        g = bsm(leg.option_type, S, leg.strike, T, leg.iv or sigma, r)
        delta += leg.qty * g.delta
        gamma += leg.qty * g.gamma
        vega += leg.qty * g.vega
        theta += leg.qty * g.theta
        rho += leg.qty * g.rho
    return {
        "delta": delta * contracts,
        "gamma": gamma * contracts,
        "vega": vega * contracts,
        "theta": theta * contracts,
        "rho": rho * contracts,
        "contracts": contracts,
    }


def stress(legs: tuple[Leg, ...], S: float, T: float, sigma: float, r: float = 0.0) -> list[dict]:
    entry_value = sum(leg.qty * leg.premium for leg in legs)
    rows = []
    for spot_shock in (-0.05, -0.02, -0.01, 0.0, 0.01, 0.02, 0.05):
        for iv_shock in (-0.10, -0.05, 0.0, 0.05, 0.10):
            value = sum(
                leg.qty * bsm(leg.option_type, S * (1 + spot_shock), leg.strike, T, max(0.01, (leg.iv or sigma) + iv_shock), r).price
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
        rows.append({
            "spot_shock": 0.0,
            "iv_shock": 0.0,
            "days": days,
            "pnl": float(value - entry_value),
        })
    return rows
