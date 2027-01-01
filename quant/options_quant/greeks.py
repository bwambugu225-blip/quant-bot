"""Black-Scholes-Merton pricing, Greeks and implied volatility."""

from __future__ import annotations

from dataclasses import dataclass
from math import exp, log, sqrt

import numpy as np
from scipy.optimize import brentq
from scipy.stats import norm

DAYS_PER_YEAR = 365.0


@dataclass(frozen=True)
class Greeks:
    price: float
    delta: float
    gamma: float
    vega: float
    theta: float
    rho: float
    d1: float
    d2: float


def bsm(
    option_type: str,
    S: float,
    K: float,
    T: float,
    sigma: float,
    r: float = 0.0,
    q: float = 0.0,
) -> Greeks:
    """European Black-Scholes-Merton with continuous yield.

    Vega is per 1 volatility point and theta is per calendar day, matching the
    desk display. The price is in the same unit as S and K.
    """
    call = option_type.lower() == "call"
    if S <= 0 or K <= 0:
        return Greeks(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    if T <= 0 or sigma <= 0:
        value = max(0.0, S - K) if call else max(0.0, K - S)
        delta = (1.0 if call else -1.0) if value > 0 else 0.0
        return Greeks(value, delta, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

    sqrt_t = sqrt(T)
    d1 = (log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    df_r = exp(-r * T)
    df_q = exp(-q * T)
    if call:
        price = S * df_q * norm.cdf(d1) - K * df_r * norm.cdf(d2)
        delta = df_q * norm.cdf(d1)
        theta = (
            -(S * df_q * norm.pdf(d1) * sigma) / (2 * sqrt_t)
            - r * K * df_r * norm.cdf(d2)
            + q * S * df_q * norm.cdf(d1)
        ) / DAYS_PER_YEAR
        rho = K * T * df_r * norm.cdf(d2) / 100.0
    else:
        price = K * df_r * norm.cdf(-d2) - S * df_q * norm.cdf(-d1)
        delta = -df_q * norm.cdf(-d1)
        theta = (
            -(S * df_q * norm.pdf(d1) * sigma) / (2 * sqrt_t)
            + r * K * df_r * norm.cdf(-d2)
            - q * S * df_q * norm.cdf(-d1)
        ) / DAYS_PER_YEAR
        rho = -K * T * df_r * norm.cdf(-d2) / 100.0
    gamma = df_q * norm.pdf(d1) / max(S * sigma * sqrt_t, 1e-12)
    vega = S * df_q * norm.pdf(d1) * sqrt_t / 100.0
    return Greeks(float(price), float(delta), float(gamma), float(vega), float(theta), float(rho), float(d1), float(d2))


def implied_volatility(
    price: float,
    option_type: str,
    S: float,
    K: float,
    T: float,
    r: float = 0.0,
    q: float = 0.0,
) -> float | None:
    if price <= 0 or S <= 0 or K <= 0 or T <= 0:
        return None
    intrinsic = max(0.0, S * exp(-q * T) - K * exp(-r * T)) if option_type.lower() == "call" else max(0.0, K * exp(-r * T) - S * exp(-q * T))
    if price <= intrinsic + 1e-10:
        return 0.0

    def objective(sigma: float) -> float:
        return bsm(option_type, S, K, T, sigma, r, q).price - price

    try:
        return float(brentq(objective, 1e-6, 5.0, maxiter=200, xtol=1e-8))
    except ValueError:
        return None


def probability_itm(option_type: str, S: float, K: float, T: float, sigma: float, r: float = 0.0, q: float = 0.0) -> float:
    """Risk-neutral probability of finishing in the money."""
    g = bsm(option_type, S, K, T, sigma, r, q)
    return float(norm.cdf(g.d2) if option_type.lower() == "call" else norm.cdf(-g.d2))


def delta_strike(S: float, T: float, sigma: float, target_delta: float, option_type: str, r: float = 0.0, q: float = 0.0) -> float:
    """Strike whose BSM delta is target_delta. Used by the backtest."""
    call = option_type.lower() == "call"
    target = abs(target_delta)
    if T <= 0 or sigma <= 0:
        return S
    # Invert N(d1) = target for a call; put uses N(-d1) = target.
    z = norm.ppf(target if call else 1.0 - target)
    return float(S * np.exp((r - q + 0.5 * sigma * sigma) * T - z * sigma * sqrt(T)))
