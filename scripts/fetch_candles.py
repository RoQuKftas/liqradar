#!/usr/bin/env python3
"""Fetch daily OHLCV candles for the bundled offline dataset.

Source: OKX v5 market candles (no API key), Coinbase Exchange candles as fallback.
Writes js/data/candles.json: { asset: { symbol, source, sourceUrl, fetchedAt, days: [[date,o,h,l,c], ...] } }

Daily candles are UTC days. The last (still-forming) candle of the current UTC day
is dropped so every row is a completed day.
"""
import json
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

OKX = "https://www.okx.com/api/v5/market/candles?instId={inst}&bar=1D&limit={limit}"
CB = "https://api.exchange.coinbase.com/products/{pair}/candles?granularity=86400"

# asset key -> (display name, OKX instId, Coinbase pair)
ASSETS = {
    "SOL": ("Solana", "SOL-USDT", "SOL-USD"),
    "BTC": ("Bitcoin", "BTC-USDT", "BTC-USD"),
    "ETH": ("Ether", "ETH-USDT", "ETH-USD"),
    "JUP": ("Jupiter", "JUP-USDT", "JUP-USD"),
    "WIF": ("dogwifhat", "WIF-USDT", None),
    "BONK": ("Bonk", "BONK-USDT", None),
}

UA = {"User-Agent": "LiqRadar-dataset-builder/1.0 (+https://github.com/RoQuKftas/liqradar)"}


def get(url, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (i + 1))
    raise last


def okx_days(inst, want=420):
    """Collect `want` daily candles ending at the most recent completed UTC day."""
    rows = {}
    after = None
    while len(rows) < want:
        url = OKX.format(inst=inst, limit=100)
        if after:
            url += f"&after={after}"
        d = get(url)
        if d.get("code") != "0" or not d.get("data"):
            break
        batch = d["data"]
        for ts, o, h, l, c, *_ in batch:
            ms = int(ts)
            day = datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
            rows[day] = [day, float(o), float(h), float(l), float(c)]
        after = batch[-1][0]
        if len(batch) < 100:
            break
        time.sleep(0.2)
    return rows


def cb_days(pair, want=420):
    rows = {}
    end = int(time.time())
    starts = []
    span = 290 * 86400
    cur_end = end
    while len(starts) * 290 < want:
        starts.append(cur_end - span)
        cur_end -= span + 86400
        if len(starts) > 4:
            break
    for s in starts:
        d = get(CB.format(pair=pair) + f"&start={datetime.utcfromtimestamp(s).isoformat()}&end="
                f"{datetime.utcfromtimestamp(min(end, s + span)).isoformat()}")
        if not isinstance(d, list):
            continue
        for ts, low, high, op, cl, vol in d:
            day = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
            rows[day] = [day, float(op), float(high), float(low), float(cl)]
        time.sleep(0.3)
    return rows


def main():
    today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    out = {}
    for key, (name, inst, pair) in ASSETS.items():
        days = {}
        source = None
        for src, fn in (("OKX", lambda: okx_days(inst)),
                        ("Coinbase", (lambda p=pair: cb_days(p)) if pair else None)):
            if fn is None:
                continue
            try:
                days = fn()
            except Exception as e:  # noqa: BLE001
                print(f"  {key}: {src} failed: {e}", file=sys.stderr)
                continue
            if len(days) >= 300:
                source = src
                break
        clean = [v for k, v in sorted(days.items()) if k < today_utc]
        clean = clean[-365:]
        if len(clean) < 200:
            print(f"  {key}: only {len(clean)} days, skipped", file=sys.stderr)
            continue
        out[key] = {
            "symbol": key,
            "name": name,
            "source": source,
            "sourceUrl": (OKX.format(inst=inst, limit=365) if source == "OKX"
                          else CB.format(pair=pair)),
            "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "from": clean[0][0],
            "to": clean[-1][0],
            "days": clean,
        }
        print(f"{key}: {len(clean)} days {clean[0][0]}..{clean[-1][0]} via {source}")
        time.sleep(0.3)
    path = "js/data/candles.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("wrote", path)


if __name__ == "__main__":
    main()
