"""Command line entry points for research and signal generation."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .backtest import backtest, write_results
from .data import fetch_dvol, fetch_okx_candles, fetch_option_chain
from .signals import build_signals


def main() -> None:
    parser = argparse.ArgumentParser(description="Institutional crypto options research engine")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("backtest", help="Run the walk-forward BTC/ETH iron-condor backtest")
    signal = sub.add_parser("signal", help="Print the current sell-only signal report")
    signal.add_argument("--currency", default="BTC", choices=["BTC", "ETH"])
    signal.add_argument("--event-checked", action="store_true")
    args = parser.parse_args()
    if args.command == "backtest":
        result = write_results()
        print(json.dumps({key: value["out_of_sample"] for key, value in result.items()}, indent=2))
        return
    payload = fetch_option_chain(args.currency)
    hourly = [row["c"] for row in fetch_okx_candles(args.currency, "1H", 300)]
    daily = [row["c"] for row in fetch_okx_candles(args.currency, "1D", 120)]
    dvol = [row[4] / 100.0 for row in fetch_dvol(args.currency, 1000)]
    reports = build_signals(
        payload, hourly, daily, dvol,
        {"trend": 0.0, "rsi": 50.0, "range_position": 0.5},
        event_checked=args.event_checked,
    )
    print(json.dumps(reports[:5], indent=2, default=str))


if __name__ == "__main__":
    main()
