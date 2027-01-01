import unittest
from math import isclose

import numpy as np

from options_quant.backtest import Trade, metrics
from options_quant.chain import OptionQuote, enrich_quote
from options_quant.greeks import bsm, delta_strike, implied_volatility
from options_quant.risk import portfolio_greeks, size_position, stress
from options_quant.scoring import WEIGHTS, score_structure
from options_quant.structure import Leg, analyze, trading_costs
from options_quant.volatility import iv_rank_percentile, realized_volatility, vol_state


class GreeksTest(unittest.TestCase):
    def test_put_call_parity(self):
        call = bsm("call", 100, 100, 1, 0.2)
        put = bsm("put", 100, 100, 1, 0.2)
        self.assertAlmostEqual(call.price - put.price, 0, places=6)

    def test_implied_vol_round_trip(self):
        price = bsm("call", 100, 105, 0.5, 0.35).price
        self.assertAlmostEqual(implied_volatility(price, "call", 100, 105, 0.5), 0.35, places=5)

    def test_delta_strike_ordering(self):
        short_put = delta_strike(100, 0.1, 0.5, 0.25, "put")
        long_put = delta_strike(100, 0.1, 0.5, 0.10, "put")
        short_call = delta_strike(100, 0.1, 0.5, 0.25, "call")
        long_call = delta_strike(100, 0.1, 0.5, 0.10, "call")
        self.assertLess(long_put, short_put)
        self.assertLess(short_put, 100)
        self.assertGreater(short_call, 100)
        self.assertGreater(long_call, short_call)


class VolatilityTest(unittest.TestCase):
    def test_constant_returns_have_zero_vol(self):
        closes = [100 * (1.001 ** i) for i in range(200)]
        self.assertLess(realized_volatility(closes, window=168), 1e-9)

    def test_iv_rank_and_percentile(self):
        history = list(np.linspace(0.2, 0.8, 100))
        rank, percentile, observations = iv_rank_percentile(history, 0.5)
        self.assertEqual(observations, 100)
        self.assertAlmostEqual(rank, 0.5, places=6)
        self.assertAlmostEqual(percentile, 0.5, places=2)

    def test_missing_history_is_null(self):
        rank, percentile, observations = iv_rank_percentile([0.2, 0.3], 0.25)
        self.assertIsNone(rank)
        self.assertIsNone(percentile)
        self.assertEqual(observations, 2)

    def test_vrp(self):
        hourly = [100 * (1.001 ** i) for i in range(200)]
        daily = [100 * (1.001 ** i) for i in range(60)]
        state = vol_state(hourly, daily, list(np.linspace(0.2, 0.8, 100)), 0.6)
        self.assertIsNotNone(state.vrp)
        self.assertGreater(state.vrp, 0)


class StructureTest(unittest.TestCase):
    def _legs(self):
        return (
            Leg("put", 45000, -1, 500, 0.5),
            Leg("put", 43000, 1, 200, 0.5),
            Leg("call", 55000, -1, 500, 0.5),
            Leg("call", 57000, 1, 200, 0.5),
        )

    def test_iron_condor_is_defined_risk(self):
        result = analyze(self._legs(), 50000, 0.5, 30 / 365)
        self.assertIsNotNone(result)
        self.assertGreater(result.credit, 0)
        self.assertLess(result.max_loss, 0)
        self.assertGreater(result.pop, 0)
        self.assertTrue(result.defined_risk)

    def test_trading_costs_charge_each_leg(self):
        legs = self._legs()
        self.assertGreater(trading_costs(legs, 50000), 0)
        self.assertGreater(trading_costs(legs, 50000), trading_costs(legs[:2], 50000))

    def test_stress_has_price_and_iv_shocks(self):
        rows = stress(self._legs(), 50000, 30 / 365, 0.5)
        self.assertGreater(len(rows), 20)
        self.assertTrue(any(row["spot_shock"] == -0.05 for row in rows))
        self.assertTrue(any(row["iv_shock"] == 0.10 for row in rows))

    def test_sizing_never_negative(self):
        result = analyze(self._legs(), 50000, 0.5, 30 / 365)
        sizing = size_position(result, 100)
        self.assertGreaterEqual(sizing.contracts, 0)
        self.assertGreaterEqual(sizing.total_max_loss, 0)


class ScoringTest(unittest.TestCase):
    def _quote(self):
        quote = OptionQuote(
            name="BTC-1JAN26-45000-P", currency="BTC", expiry=0, strike=45000,
            option_type="put", spot=50000, mid=500, bid=490, ask=510, iv=0.55,
            open_interest=500, volume=20, dte=30,
        )
        return enrich_quote(quote, 0.45)

    def test_weights_sum_to_one(self):
        self.assertAlmostEqual(sum(WEIGHTS.values()), 1.0)

    def test_hard_filter_rejects_thin_open_interest(self):
        quote = self._quote()
        quote.open_interest = 2
        result = analyze((Leg("put", 45000, -1, 500, 0.55),), 50000, 0.45, 30 / 365)
        state = vol_state([100] * 200, [100] * 60, list(np.linspace(0.2, 0.8, 100)), 0.55)
        signal = score_structure(
            result, [quote], state, {"trend": 0, "rsi": 50, "range_position": 0.5},
            dte=30, event_checked=True,
        )
        self.assertIn("NO TRADE", signal.decision)
        self.assertTrue(signal.hard_filters)

    def test_score_is_bounded(self):
        quote = self._quote()
        result = analyze((Leg("put", 45000, -1, 500, 0.55),), 50000, 0.45, 30 / 365)
        state = vol_state([100] * 200, [100] * 60, list(np.linspace(0.2, 0.8, 100)), 0.55)
        signal = score_structure(
            result, [quote], state, {"trend": 0, "rsi": 50, "range_position": 0.5},
            dte=30, event_checked=True,
        )
        self.assertGreaterEqual(signal.score, 0)
        self.assertLessEqual(signal.score, 100)


class BacktestMetricsTest(unittest.TestCase):
    def test_metrics(self):
        trades = [
            Trade(1, 2, 100, 0.5, 0.4, 0.7, 0.1, 100, 1000, 100, 0.1, "iron_condor", 90, 80, 110, 120),
            Trade(3, 4, 100, 0.5, 0.4, 0.7, 0.1, 100, 1000, -50, -0.05, "iron_condor", 90, 80, 110, 120),
        ]
        result = metrics(trades)
        self.assertEqual(result["trades"], 2)
        self.assertAlmostEqual(result["win_rate"], 0.5)
        self.assertAlmostEqual(result["total_pnl"], 50)


if __name__ == "__main__":
    unittest.main()
