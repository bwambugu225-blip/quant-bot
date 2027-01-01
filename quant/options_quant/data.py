"""Public data adapters used by the research engine and backtest."""

from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

DERIBIT = "https://www.deribit.com/api/v2/public"
OKX = "https://www.okx.com"
CACHE = Path(__file__).resolve().parent.parent / "data"
CACHE.mkdir(parents=True, exist_ok=True)


def _get(url: str, timeout: int = 20):
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "quant-options/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def deribit(method: str, **params):
    query = urllib.parse.urlencode(params)
    return _get(f"{DERIBIT}/{method}?{query}").get("result")


def fetch_dvol(currency: str = "BTC", days: int = 1000) -> list[list[float]]:
    now = int(time.time() * 1000)
    start = now - days * 86400000
    result = deribit(
        "get_volatility_index_data",
        currency=currency,
        start_timestamp=start,
        end_timestamp=now,
        resolution="1D",
    )
    return result.get("data", [])


def fetch_candles(currency: str = "BTC", days: int = 1000) -> list[dict]:
    now = int(time.time() * 1000)
    start = now - days * 86400000
    instrument = f"{currency}-PERPETUAL"
    result = deribit(
        "get_tradingview_chart_data",
        instrument_name=instrument,
        start_timestamp=start,
        end_timestamp=now,
        resolution="1D",
    )
    rows = []
    for index, ts in enumerate(result.get("ticks", [])):
        rows.append({
            "t": int(ts),
            "o": float(result["open"][index]),
            "h": float(result["high"][index]),
            "l": float(result["low"][index]),
            "c": float(result["close"][index]),
            "v": float(result["volume"][index]),
        })
    return rows


def fetch_option_chain(currency: str = "BTC") -> dict:
    instruments = deribit("get_instruments", currency=currency, kind="option", expired="false") or []
    books = deribit("get_book_summary_by_currency", currency=currency, kind="option") or []
    return {"currency": currency, "ts": int(time.time() * 1000), "instruments": instruments, "books": books}


def fetch_okx_candles(currency: str = "BTC", bar: str = "1H", limit: int = 300) -> list[dict]:
    inst = f"{currency}-USDT"
    payload = _get(f"{OKX}/api/v5/market/candles?instId={inst}&bar={bar}&limit={limit}")
    rows = []
    for row in payload.get("data", []):
        rows.append({
            "t": int(row[0]),
            "o": float(row[1]),
            "h": float(row[2]),
            "l": float(row[3]),
            "c": float(row[4]),
            "v": float(row[5]),
        })
    return sorted(rows, key=lambda row: row["t"])


def cached(name: str, loader, max_age_seconds: int = 6 * 3600):
    path = CACHE / name
    if path.exists() and time.time() - path.stat().st_mtime < max_age_seconds:
        return json.loads(path.read_text())
    value = loader()
    path.write_text(json.dumps(value))
    return value
