#!/usr/bin/env python3
"""Build js/data/coingecko.json — the primary price series behind LiqRadar's frequency test.

One request per asset to Coingecko's market_chart endpoint (365 days, daily interval).
The response is stored as daily closes with their timestamps, so the app can rebuild daily
candles offline (open = high = low = close = the day's close) and never needs a key to answer.

Why closes and not OHLC: Coingecko's /coins/{id}/ohlc endpoint returns 4-day buckets for a
365-day window, which cannot be cut into 7-day windows. Daily closes can. The intraday
high/low needed for the stricter wick test comes from OKX daily candles (scripts/fetch_candles.py),
and both series are shown side by side on the page.

Usage
    python3 scripts/fetch_coingecko.py              # write js/data/coingecko.json
    python3 scripts/fetch_coingecko.py --dry-run    # fetch and report, write nothing
    COINGECKO_API_KEY=CG-... python3 scripts/fetch_coingecko.py   # demo key (higher limits)

The public endpoint is rate-limited (a handful of calls a minute); the script paces itself and
backs off on 429. No key is ever written to the output file.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENUES = os.path.join(ROOT, "js", "data", "venues.json")
OUT = os.path.join(ROOT, "js", "data", "coingecko.json")
PUBLIC = "https://api.coingecko.com/api/v3"
PRO = "https://pro-api.coingecko.com/api/v3"
PATH = "/coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily"


def endpoint_and_headers():
    key = (os.environ.get("COINGECKO_API_KEY") or "").strip()
    if not key:
        return PUBLIC, {}
    if key.startswith("CG-"):
        return PUBLIC, {"x-cg-demo-api-key": key}
    return PRO, {"x-cg-pro-api-key": key}


def get_json(url: str, headers: dict, attempts: int = 4) -> dict:
    delay = 20.0
    for i in range(attempts):
        request = urllib.request.Request(url, headers={"accept": "application/json", **headers})
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")[:200]
            if exc.code == 429 and i + 1 < attempts:
                print(f"    429 rate limited — waiting {delay:.0f}s", file=sys.stderr)
                time.sleep(delay)
                delay *= 1.8
                continue
            raise SystemExit(f"HTTP {exc.code} for {url}: {body}")
        except urllib.error.URLError as exc:
            if i + 1 < attempts:
                print(f"    network error ({exc.reason}) — retrying", file=sys.stderr)
                time.sleep(8)
                continue
            raise SystemExit(f"network error for {url}: {exc.reason}")
    raise SystemExit(f"gave up on {url}")


def iso_day(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


def build_asset(symbol: str, coingecko_id: str, base: str, headers: dict) -> dict:
    url = base + PATH.format(id=coingecko_id)
    body = get_json(url, headers)
    prices = body.get("prices") or []
    volumes = body.get("total_volumes") or []
    if len(prices) < 300:
        raise SystemExit(f"{symbol}: Coingecko returned only {len(prices)} daily points")

    # Collapse to one point per UTC day (keep the last reading of the day), oldest first.
    per_day: dict[str, float] = {}
    for ms, price in prices:
        if price is None or not isinstance(price, (int, float)) or price <= 0:
            continue
        per_day[iso_day(int(ms))] = round(float(price), 10)
    days = sorted(per_day.items())

    vol_by_day: dict[str, float] = {}
    for ms, volume in volumes:
        if isinstance(volume, (int, float)) and volume >= 0:
            vol_by_day[iso_day(int(ms))] = round(float(volume), 2)

    return {
        "coingeckoId": coingecko_id,
        "from": days[0][0],
        "to": days[-1][0],
        "days": len(days),
        "closes": [[day, price] for day, price in days],
        "volumes": [[day, vol_by_day[day]] for day, _ in days if day in vol_by_day],
    }


def main() -> int:
    dry = "--dry-run" in sys.argv
    with open(VENUES, encoding="utf-8") as f:
        venues = json.load(f)

    base, headers = endpoint_and_headers()
    plan = ".env COINGECKO_API_KEY set" if headers else "no key (public, rate-limited)"
    print(f"Coingecko series — {plan} — {base}")

    out: dict = {}
    for index, asset in enumerate(venues["assets"]):
        symbol = asset["symbol"]
        print(f"  {symbol:5s} /coins/{asset['coingeckoId']}/market_chart?days=365")
        row = build_asset(symbol, asset["coingeckoId"], base, headers)
        print(f"        {row['days']} daily closes, {row['from']} → {row['to']}, "
              f"last {row['closes'][-1][1]}")
        out[symbol] = row
        if index + 1 < len(venues["assets"]):
            time.sleep(3.0)

    payload = {
        "meta": {
            "source": "Coingecko API",
            "endpoint": PATH,
            "attribution": "Data provided by Coingecko",
            "attributionUrl": "https://www.coingecko.com",
            "granularity": "daily closes (UTC)",
            "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "keyless": not bool(headers),
            "note": (
                "Daily closes only. Coingecko's public OHLC endpoint buckets a 365-day window into "
                "4-day candles, so intraday highs and lows are not available from it; the stricter "
                "wick test on this page uses OKX daily candles instead."
            ),
        },
        **out,
    }

    if dry:
        print("dry run — nothing written")
        return 0

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"), ensure_ascii=False)
    size = os.path.getsize(OUT)
    print(f"wrote {OUT} ({size / 1024:.1f} KB, {len(out)} assets)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
