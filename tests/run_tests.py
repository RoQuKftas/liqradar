#!/usr/bin/env python3
"""LiqRadar test suite.

Three jobs:
  1. Check the engine against independent implementations (root-finding, brute force)
     and against the worked examples / formulas published by the venues themselves.
  2. Emit tests/cases.json, the same inputs and expected values, so the browser
     test page holds js/math.js to identical numbers.
  3. Print a PASS/FAIL summary suitable for EVALUATION.md.

Run:  python3 tests/run_tests.py            # run the suite
      python3 tests/run_tests.py --write-cases   # also rewrite tests/cases.json
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engine import (  # noqa: E402
    adverse_excursions, candles_from_closes, distance_to_liquidation, empirical_from_closes, empirical_probability,
    gbm_probability,
    liquidation_by_bisection, liquidation_for_venue, liquidation_price, liquidation_price_linear,
    normal_cdf, position_size, realized_vol, risk_band,
)

RESULTS = []
CASES = []


def check(case_id, ok, detail=""):
    RESULTS.append({"id": case_id, "ok": bool(ok), "detail": detail})


def close(a, b, tol=1e-9):
    if a is None or b is None:
        return a is b
    if isinstance(a, str) or isinstance(b, str):
        return a == b
    scale = max(1.0, abs(a), abs(b))
    return abs(a - b) <= tol * scale


def matches(got, expected, tol=1e-9):
    """Recursive comparison: numbers within tolerance, strings and nulls exact."""
    if isinstance(expected, dict):
        if not isinstance(got, dict):
            return False
        return all(k in got and matches(got[k], v, tol) for k, v in expected.items())
    if isinstance(expected, list):
        return (isinstance(got, list) and len(got) == len(expected)
                and all(matches(g, e, tol) for g, e in zip(got, expected)))
    return close(got, expected, tol)


def case(case_id, fn, args, expected, tol=1e-9):
    """Register a conformance case for the browser and check the Python value matches."""
    got = FUNCS[fn](**args)
    ok = matches(got, expected, tol)
    check(case_id, ok, f"{fn} {got!r} vs expected {expected!r}")
    CASES.append({"id": case_id, "fn": fn, "args": args, "expected": expected, "tol": tol})


def verdict_sentence(asset, side, leverage, distance, probability, horizon):
    if probability is None or distance is None:
        return "Not enough data to judge this position. Check the inputs."
    side_word = "long" if side == "long" else "short"
    direction = "down" if side == "long" else "up"
    if distance <= 0:
        return (f"At {leverage}× this {side_word} is liquidatable at its entry price: the maintenance "
                f"margin plus fees already exceed your margin. Lower the leverage or add collateral.")
    return (f"Your {leverage}× {side_word} on {asset} is liquidated if {asset} moves {direction} "
            f"{distance * 100:.1f}%. Over the last year, {asset} moved that far against a {side_word} "
            f"within {horizon} days in {round(probability * 100)}% of {horizon}-day windows.")


FUNCS = {
    "liquidationPrice": lambda **k: liquidation_price(
        k["entry"], k["leverage"], k.get("side", "long"), k.get("mmr", 0),
        k.get("entryFeeRate", 0), k.get("exitFeeRate", 0)),
    "liquidationPriceLinear": lambda **k: liquidation_price_linear(
        k["entry"], k["leverage"], k.get("side", "long"), k.get("mmr", 0), k.get("feeRate", 0)),
    "distanceToLiquidation": lambda **k: distance_to_liquidation(
        k["entry"], k["liquidation"], k.get("side", "long")),
    "positionSize": lambda **k: position_size(k["entry"], k["leverage"], k["collateral"]),
    "empiricalProbability": lambda **k: empirical_probability(
        k["days"], k.get("side", "long"), k["distance"], k.get("horizon", 7)),
    "realizedVol": lambda **k: realized_vol(k["days"], k.get("window", 30)),
    "empiricalFromCloses": lambda **k: empirical_from_closes(
        k["closes"], k.get("side", "long"), k["distance"], k.get("horizon", 7)),
    "candlesFromCloses": lambda **k: candles_from_closes(k["closes"]),
    "gbmProbability": lambda **k: gbm_probability(k["distance"], k["sigma"], k.get("horizonDays", 7)),
    "riskBand": lambda **k: risk_band(k["p"]),
    "liquidationForVenue": lambda **k: liquidation_for_venue(
        k["entry"], k["leverage"], k["side"], k["collateral"], k["venue"]),
    "verdictSentence": lambda **k: verdict_sentence(
        k["asset"], k["side"], k["leverage"], k["distance"], k["probability"], k["horizon"]),
}


def synthetic_days(n=90, seed=42):
    """Deterministic daily candles so both runtimes run the empirical tests on the same data."""
    x = seed
    rows = []
    price = 100.0
    from datetime import date, timedelta
    day = date(2026, 1, 1)
    for i in range(n):
        x = (1103515245 * x + 12345) % (2 ** 31)
        r1 = (x / 2 ** 31) - 0.5
        x = (1103515245 * x + 12345) % (2 ** 31)
        r2 = x / 2 ** 31
        drift = 0.0015 * math.sin(i / 6.0)
        ret = drift + 0.035 * r1 - 0.004
        open_ = price
        price = max(5.0, price * (1 + ret))
        high = max(open_, price) * (1 + 0.012 * r2)
        low = min(open_, price) * (1 - 0.012 * r2 * (1 + abs(r1)))
        rows.append([(day + timedelta(days=i)).isoformat(), round(open_, 4), round(high, 4),
                     round(low, 4), round(price, 4)])
    return rows


SYN = synthetic_days()


def main():
    write_cases = "--write-cases" in sys.argv

    # ---- 1. Venue-published worked examples and formulas -------------------
    # Velocity docs, Liquidations > Worked example: $10,000 USDT, long 1,000 SOL-PERP
    # at $100, 3% maintenance ratio, no fees -> liquidatable at $92.78 (drop of 7.22%).
    liq = liquidation_price(100, 10, "long", 0.03, 0, 0)
    check("doc-velocity-worked-example-price", abs(liq - 92.78) <= 0.005, f"{liq:.6f} vs 92.78")
    d = distance_to_liquidation(100, 100 * (1 - 0.1) / (1 - 0.03), "long")
    check("doc-velocity-worked-example-distance", abs(d - 0.0722) <= 0.00005, f"{d:.6f} vs 0.0722")

    # Jupiter docs, Liquidation > Liquidation Price Formula (JLP markets). Their published form is
    #   liq_long = price - ((collateral_size - close_fee - borrow_fee - size / max_lev) * price) / size
    # which is the first-order form, so our linear function must match it exactly and the exact
    # solver must stay within a tenth of a percent of it.
    for entry, lev, side in ((150.0, 20.0, "long"), (150.0, 20.0, "short"), (72.4, 10.0, "long")):
        size = 1000.0 * lev
        collateral = size / lev
        close_fee = size * 0.0006
        max_lev = 500.0
        if side == "long":
            doc = entry - ((collateral - close_fee - 0 - size / max_lev) * entry) / size
        else:
            doc = entry + ((collateral - close_fee - 0 - size / max_lev) * entry) / size
        linear = liquidation_price_linear(entry, lev, side, 1 / max_lev, 0.0006)
        exact = liquidation_price(entry, lev, side, 1 / max_lev, 0.0006, 0.0006)
        check(f"doc-jupiter-formula-{side}-{int(entry)}", close(linear, doc, 1e-12),
              f"linear {linear:.9f} vs docs {doc:.9f}")
        check(f"doc-jupiter-exact-vs-published-{side}-{int(entry)}",
              abs(exact - doc) / doc < 0.001, f"{exact:.9f} vs docs {doc:.9f}")

    # Pacifica docs, Liquidations > Liquidation Price Formula. position_size is in base units:
    # liq = [price - side * position_margin / position_size] / (1 - side / max_lev / 2)
    for entry, lev, side, max_lev in ((72.4, 10, "long", 20), (72.4, 7, "short", 20),
                                      (2500.0, 20, "long", 25)):
        notional = 500.0 * lev
        size_base = notional / entry
        margin = notional / lev
        sgn = 1 if side == "long" else -1
        doc = (entry - sgn * margin / size_base) / (1 - sgn / max_lev / 2)
        ours = liquidation_price(entry, lev, side, 1 / (2 * max_lev), 0.0, 0.0)
        check(f"doc-pacifica-formula-{side}-{int(entry)}-{lev}x", close(ours, doc, 1e-12),
              f"{ours:.9f} vs docs {doc:.9f}")

    # ---- 2. Independent root-finding cross-check --------------------------
    grid = []
    for entry in (72.4, 2500.0, 1.0, 340.0):
        for lev in (1.5, 2, 5, 10, 20, 25, 50):
            for side in ("long", "short"):
                grid.append((entry, lev, side, 0.002, 0.0006, 0.0006))
    for entry, lev, side, mmr, fo, fc in grid[:12]:
        ours = liquidation_price(entry, lev, side, mmr, fo, fc)
        bis = liquidation_by_bisection(entry, lev, side, mmr, fo, fc)
        check(f"bisection-{side}-{int(entry)}-{lev}x", bis is not None and close(ours, bis, 2e-7),
              f"{ours:.9f} vs bisection {bis:.9f}")

    # ---- 3. The linear approximation the brief starts from ----------------
    worst = 0.0
    for entry in (72.4, 2500.0):
        for lev in (5, 10, 20):
            for side in ("long", "short"):
                exact = liquidation_price(entry, lev, side, 0.025, 0.0004, 0.0004)
                approx = liquidation_price_linear(entry, lev, side, 0.025, 0.0004)
                rel = abs(exact - approx) / exact
                worst = max(worst, rel)
    check("linear-approximation-within-1pct-above-5x", worst < 0.01, f"max relative gap {worst:.5f}")
    low_leverage_gap = abs(liquidation_price(100, 2, "long", 0.025, 0.0004, 0.0004)
                           - liquidation_price_linear(100, 2, "long", 0.025, 0.0004)) / 51.34
    check("linear-gap-grows-at-low-leverage", 0.01 < low_leverage_gap < 0.05,
          f"2x gap {low_leverage_gap:.4f}")
    # At 50x with a 2.5% maintenance ratio both forms put liquidation above the entry price:the
    # position is liquidatable at entry, which the UI must say rather than hide.
    linear_50 = liquidation_price_linear(72.4, 50, "long", 0.025, 0.0004)
    exact_50 = liquidation_price(72.4, 50, "long", 0.025, 0.0004, 0.0004)
    check("liquidatable-at-entry-flagged",
          exact_50 is not None and exact_50 > 72.4 and linear_50 > 72.4,
          f"exact {exact_50:.4f}, linear {linear_50:.4f}")

    # ---- 4. Guards --------------------------------------------------------
    check("guard-zero-entry", liquidation_price(0, 10) is None)
    check("guard-negative-leverage", liquidation_price(100, -3) is None)
    check("guard-leverage-below-1", liquidation_price(100, 0.9) is None)
    check("guard-negative-mmr", liquidation_price(100, 10, "long", -0.1) is None)
    check("guard-mm-over-100pct", liquidation_price(100, 10, "long", 1.0, 0, 0.0006) is None)
    try:
        liquidation_price(100, 10, "sideways")
        check("guard-unknown-side", False, "no error raised")
    except ValueError:
        check("guard-unknown-side", True)

    # ---- 5. Empirical probability against brute force ---------------------
    days = SYN
    for side in ("long", "short"):
        for dist in (0.0, 0.01, 0.03, 0.06, 0.12, 0.5):
            got = empirical_probability(days, side=side, distance=dist, horizon=7)
            hits = 0
            total = 0
            for t in range(len(days) - 7):
                base = days[t][4]
                if side == "long":
                    ext = min(days[k][3] for k in range(t + 1, t + 8))
                    adverse = (base - ext) / base
                else:
                    ext = max(days[k][2] for k in range(t + 1, t + 8))
                    adverse = (ext - base) / base
                total += 1
                if adverse >= dist:
                    hits += 1
            check(f"emp-bruteforce-{side}-{dist}", got["hits"] == hits and got["windows"] == total,
                  f"{got['hits']}/{got['windows']} vs brute {hits}/{total}")

    # monotonicity in distance
    ps = [empirical_probability(days, side="long", distance=d, horizon=7)["probability"]
          for d in (0.01, 0.02, 0.04, 0.08, 0.16)]
    check("emp-monotone-in-distance", all(ps[i] >= ps[i + 1] for i in range(len(ps) - 1)), str(ps))

    # horizon handling
    p1 = empirical_probability(days, side="long", distance=0.02, horizon=1)
    p30 = empirical_probability(days, side="long", distance=0.02, horizon=30)
    check("emp-longer-horizon-more-likely", p30["probability"] >= p1["probability"],
          f"{p1['probability']:.3f} -> {p30['probability']:.3f}")
    check("emp-window-count", p1["windows"] == len(days) - 1 and p30["windows"] == len(days) - 30,
          f"{p1['windows']} / {p30['windows']}")
    check("emp-empty-when-horizon-too-long",
          empirical_probability(days[:5], side="long", distance=0.02, horizon=7) is None)

    # ---- 6. GBM benchmark -------------------------------------------------
    check("gbm-symmetry-one-sigma-week",
          close(gbm_probability(0.05, 0.05 / math.sqrt(7 / 365), 7), 2 * normal_cdf(-1), 1e-9),
          "d = sigma*sqrt(T) gives 2*Phi(-1)")
    check("gbm-zero-distance", gbm_probability(0.0, 0.5, 7) == 1.0)
    check("gbm-zero-vol", gbm_probability(0.05, 0.0, 7) == 0.0)
    check("gbm-none-sigma", gbm_probability(0.05, None, 7) is None)
    check("gbm-range", 0 <= gbm_probability(0.02, 0.8, 7) <= 1)

    # ---- 7. Realised volatility ------------------------------------------
    flat = [["d", 1, 1, 1, 100.0] for _ in range(40)]
    check("vol-flat-series-zero", close(realized_vol(flat), 0.0), f"{realized_vol(flat)}")
    check("vol-synthetic-positive", realized_vol(days) > 0, f"{realized_vol(days):.4f}")
    check("vol-too-few-points", realized_vol(days[:2]) is None)

    # ---- 8. Risk bands ----------------------------------------------------
    for p, key in ((0.01, "low"), (0.10, "moderate"), (0.30, "high"), (0.60, "extreme"), (None, "unknown")):
        check(f"band-{key}", risk_band(p)["key"] == key, str(risk_band(p)))

    # ---- 9. Position size and cost ---------------------------------------
    check("size-basic", close(position_size(100, 10, 500)["size"], 50.0))
    check("notional-basic", close(position_size(100, 10, 500)["notional"], 5000.0))

    venue = {"slug": "pacifica", "takerFeeBps": 4, "maintenanceMarginFraction": 0.025,
             "fundingRatePerHour": 0.0000125}
    cost = liquidation_for_venue(72.4, 10, "long", 500, venue)
    check("cost-fees-only", close(cost["sevenDayFees"], 5000 * 0.0008), f"{cost['sevenDayFees']}")
    check("cost-funding-included", close(cost["sevenDayFunding"], 5000 * 0.0000125 * 168),
          f"{cost['sevenDayFunding']}")
    check("cost-complete-flag", cost["costComplete"] is True)
    venue2 = {"slug": "gmx", "takerFeeBps": 6, "maintenanceMarginFraction": 0.01}
    cost2 = liquidation_for_venue(72.4, 10, "long", 500, venue2)
    check("cost-incomplete-without-funding", cost2["costComplete"] is False and
          close(cost2["sevenDayCost"], cost2["sevenDayFees"]))

    # ---- 10. Browser conformance cases -----------------------------------
    # Liquidation price across the venues' real parameters.
    liq_cases = [
        ("liq-velocity-doc-example", dict(entry=100, leverage=10, side="long", mmr=0.03)),
        ("liq-jupiter-jlp-sol-long", dict(entry=72.4, leverage=10, side="long", mmr=0.002,
                                          entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-jupiter-jlp-btc-short", dict(entry=96000, leverage=20, side="short", mmr=0.002,
                                           entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-pacifica-sol-long", dict(entry=72.4, leverage=20, side="long", mmr=0.025,
                                       entryFeeRate=0.0004, exitFeeRate=0.0004)),
        ("liq-pacifica-sol-short", dict(entry=72.4, leverage=5, side="short", mmr=0.025,
                                        entryFeeRate=0.0004, exitFeeRate=0.0004)),
        ("liq-phoenix-sol-long", dict(entry=72.4, leverage=25, side="long", mmr=0.02,
                                      entryFeeRate=0.00035, exitFeeRate=0.00035)),
        ("liq-flash-major-short", dict(entry=72.4, leverage=50, side="short", mmr=0.001,
                                       entryFeeRate=0.0002, exitFeeRate=0.0002)),
        ("liq-flash-meme-long", dict(entry=0.00002, leverage=20, side="long", mmr=0.02,
                                     entryFeeRate=0.001, exitFeeRate=0.001)),
        ("liq-gmx-synthetic-long", dict(entry=72.4, leverage=10, side="long", mmr=0.01,
                                        entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-eth-1x-long", dict(entry=3100, leverage=1, side="long", mmr=0.002,
                                 entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-eth-1x-short", dict(entry=3100, leverage=1, side="short", mmr=0.002,
                                  entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-bonk-40x-short", dict(entry=0.0000085, leverage=40, side="short", mmr=0.05,
                                    entryFeeRate=0.0006, exitFeeRate=0.0006)),
        ("liq-no-fee-long", dict(entry=150, leverage=5, side="long", mmr=0.005)),
        ("liq-no-fee-short", dict(entry=150, leverage=5, side="short", mmr=0.005)),
        ("liq-high-leverage-100x", dict(entry=72.4, leverage=100, side="long", mmr=0.001,
                                        entryFeeRate=0.0004, exitFeeRate=0.0004)),
        ("liq-mmr-exactly-fee", dict(entry=72.4, leverage=12, side="long", mmr=0.005,
                                     entryFeeRate=0.0025, exitFeeRate=0.0025)),
        ("liq-impossible-null", dict(entry=72.4, leverage=10, side="long", mmr=1.0)),
        ("liq-zero-entry-null", dict(entry=0, leverage=10, side="long", mmr=0.02)),
        ("liq-side-error-free", dict(entry=1.25, leverage=33.3, side="short", mmr=0.0075,
                                      entryFeeRate=0.0009, exitFeeRate=0.0009)),
        ("liq-large-notional", dict(entry=96000, leverage=2, side="long", mmr=0.01,
                                    entryFeeRate=0.0006, exitFeeRate=0.0006)),
    ]
    for cid, args in liq_cases:
        expected = liquidation_price(args["entry"], args["leverage"], args["side"],
                                     args.get("mmr", 0), args.get("entryFeeRate", 0),
                                     args.get("exitFeeRate", 0))
        case(cid, "liquidationPrice", args, expected)

    for cid, args in [
        ("dist-long", dict(entry=100, liquidation=90, side="long")),
        ("dist-short", dict(entry=100, liquidation=110, side="short")),
        ("dist-long-beyond-entry", dict(entry=100, liquidation=103, side="long")),
        ("dist-zero", dict(entry=100, liquidation=100, side="long")),
        ("dist-null", dict(entry=100, liquidation=None, side="long")),
        ("dist-small-price", dict(entry=0.00002, liquidation=0.000018, side="long")),
    ]:
        case(cid, "distanceToLiquidation", args,
             distance_to_liquidation(args["entry"], args["liquidation"], args["side"]))

    for cid, args in [
        ("linear-long-10x", dict(entry=100, leverage=10, side="long", mmr=0.03, feeRate=0.0006)),
        ("linear-short-10x", dict(entry=100, leverage=10, side="short", mmr=0.03, feeRate=0.0006)),
        ("linear-long-50x", dict(entry=72.4, leverage=50, side="long", mmr=0.001, feeRate=0.0002)),
        ("linear-short-3x", dict(entry=2500, leverage=3, side="short", mmr=0.01, feeRate=0.00035)),
        ("linear-1x", dict(entry=1, leverage=1, side="long", mmr=0.002, feeRate=0)),
    ]:
        case(cid, "liquidationPriceLinear", args,
             liquidation_price_linear(args["entry"], args["leverage"], args["side"],
                                      args.get("mmr", 0), args.get("feeRate", 0)))

    for cid, args in [
        ("size-10x-500", dict(entry=72.4, leverage=10, collateral=500)),
        ("size-1x-1000", dict(entry=1, leverage=1, collateral=1000)),
        ("size-25x-80", dict(entry=2500, leverage=25, collateral=80)),
        ("size-50x-40", dict(entry=0.00002, leverage=50, collateral=40)),
    ]:
        ps = position_size(args["entry"], args["leverage"], args["collateral"])
        case(cid, "positionSize", args, ps)

    for cid, side, dist, horizon in [
        ("emp-sol-long-7d-2pct", "long", 0.02, 7),
        ("emp-sol-long-7d-6pct", "long", 0.06, 7),
        ("emp-sol-short-7d-4pct", "short", 0.04, 7),
        ("emp-sol-long-1d-1pct", "long", 0.01, 1),
        ("emp-sol-long-30d-10pct", "long", 0.10, 30),
        ("emp-sol-long-impossible", "long", 0.99, 7),
    ]:
        got = empirical_probability(SYN, side=side, distance=dist, horizon=horizon)
        case(cid, "empiricalProbability",
             {"days": SYN, "side": side, "distance": dist, "horizon": horizon},
             {"probability": got["probability"], "hits": got["hits"], "windows": got["windows"],
              "median": got["median"], "p25": got["p25"], "p75": got["p75"]}, 1e-9)

    closes = [row[4] for row in SYN]
    for cid, side, dist, horizon in (("empcloses-long-4pct", "long", 0.04, 7),
                                     ("empcloses-short-3pct", "short", 0.03, 7)):
        got = empirical_from_closes(closes, side, dist, horizon)
        case(cid, "empiricalFromCloses", {"closes": closes, "side": side, "distance": dist,
                                          "horizon": horizon},
             {"probability": got["probability"], "hits": got["hits"], "windows": got["windows"]})
    check("empcloses-lower-than-wick-test",
          empirical_from_closes(closes, "long", 0.04, 7)["probability"]
          <= empirical_probability(SYN, "long", 0.04, 7)["probability"],
          "close-only frequency cannot exceed the wick-based one")

    # The page feeds Coingecko's daily closes through the candle engine, so turning a close series
    # into candles must reproduce the close-only frequency exactly — that equivalence is what makes
    # the headline number a Coingecko number rather than a different calculation.
    for cid, side, dist in (("cg-candles-long", "long", 0.04), ("cg-candles-short", "short", 0.03)):
        as_candles = empirical_probability(candles_from_closes(list(enumerate(closes))), side, dist, 7)
        direct = empirical_from_closes(closes, side, dist, 7)
        check(f"{cid}-matches-close-test",
              as_candles["probability"] == direct["probability"]
              and as_candles["hits"] == direct["hits"],
              f'{as_candles["probability"]} vs {direct["probability"]}')
        check(f"{cid}-not-above-wick-test",
              as_candles["probability"] <= empirical_probability(SYN, side, dist, 7)["probability"],
              "closes cannot exceed the wick count")

    for cid, closes_in in (
        ("cgc-pairs", [["2026-01-01", 100.0], ["2026-01-02", 0], ["bad"], ["2026-01-03", 101.5]]),
        ("cgc-empty", []),
        ("cgc-flat", [["2026-01-01", 50.0], ["2026-01-02", 50.0]]),
    ):
        case(cid, "candlesFromCloses", {"closes": closes_in}, candles_from_closes(closes_in))

    case("vol-synthetic-30d", "realizedVol", {"days": SYN, "window": 30}, realized_vol(SYN, 30), 1e-9)
    case("vol-synthetic-7d", "realizedVol", {"days": SYN, "window": 7}, realized_vol(SYN, 7), 1e-9)
    case("vol-flat", "realizedVol", {"days": flat, "window": 30}, 0.0, 1e-12)

    for cid, args in [
        ("gbm-2pct-80vol-7d", dict(distance=0.02, sigma=0.8, horizonDays=7)),
        ("gbm-6pct-80vol-7d", dict(distance=0.06, sigma=0.8, horizonDays=7)),
        ("gbm-10pct-40vol-30d", dict(distance=0.10, sigma=0.4, horizonDays=30)),
        ("gbm-1pct-120vol-1d", dict(distance=0.01, sigma=1.2, horizonDays=1)),
        ("gbm-zero", dict(distance=0.0, sigma=0.8, horizonDays=7)),
        ("gbm-no-vol", dict(distance=0.05, sigma=0.0, horizonDays=7)),
        ("gbm-null", dict(distance=None, sigma=0.8, horizonDays=7)),
        ("gbm-30d-5pct", dict(distance=0.05, sigma=0.6, horizonDays=30)),
    ]:
        case(cid, "gbmProbability", args,
             gbm_probability(args["distance"], args["sigma"], args["horizonDays"]), 1e-6)

    for cid, p in (("band-low", 0.03), ("band-mod", 0.12), ("band-high", 0.25),
                   ("band-extreme", 0.5), ("band-none", None)):
        case(cid, "riskBand", {"p": p}, risk_band(p))

    for cid, args in [
        ("venue-pacifica-cost", dict(entry=72.4, leverage=10, side="long", collateral=500,
                                     venue=venue)),
        ("venue-gmx-cost", dict(entry=72.4, leverage=10, side="long", collateral=500, venue=venue2)),
        ("venue-jupiter-cost", dict(entry=96000, leverage=20, side="short", collateral=2000,
                                    venue={"slug": "jupiter", "takerFeeBps": 6,
                                           "maintenanceMarginFraction": 0.002})),
        ("venue-short-pacifica", dict(entry=72.4, leverage=20, side="short", collateral=250,
                                      venue=venue)),
    ]:
        cost_expected = liquidation_for_venue(args["entry"], args["leverage"], args["side"],
                                              args["collateral"], args["venue"])
        case(cid, "liquidationForVenue", args,
             {k: cost_expected[k] for k in ("liquidation", "distance", "notional", "sevenDayFees",
                                            "sevenDayCost")}, 1e-9)

    for cid, args, expected in [
        ("verdict-typical", dict(asset="SOL", side="long", leverage=10, distance=0.0984,
                                 probability=0.31, horizon=7),
         "Your 10× long on SOL is liquidated if SOL moves down 9.8%. Over the last year, SOL moved "
         "that far against a long within 7 days in 31% of 7-day windows."),
        ("verdict-short", dict(asset="BTC", side="short", leverage=20, distance=0.0492,
                               probability=0.18, horizon=7),
         "Your 20× short on BTC is liquidated if BTC moves up 4.9%. Over the last year, BTC moved "
         "that far against a short within 7 days in 18% of 7-day windows."),
        ("verdict-at-entry", dict(asset="BONK", side="short", leverage=20, distance=-0.001,
                                  probability=1.0, horizon=7),
         "At 20× this short is liquidatable at its entry price: the maintenance margin plus fees already "
         "exceed your margin. Lower the leverage or add collateral."),
        ("verdict-no-data", dict(asset="ETH", side="long", leverage=5, distance=None,
                                 probability=None, horizon=7),
         "Not enough data to judge this position. Check the inputs."),
    ]:
        case(cid, "verdictSentence", args, expected)

    # ---- summary ---------------------------------------------------------
    passed = sum(1 for r in RESULTS if r["ok"])
    failed = [r for r in RESULTS if not r["ok"]]
    print(f"LiqRadar engine tests: {passed}/{len(RESULTS)} PASS")
    for r in failed:
        print(f"  FAIL {r['id']}: {r['detail']}")

    if write_cases:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases.json")
        encoded = []
        for c in CASES:
            args = dict(c["args"])
            if "days" in args:
                if args["days"] is SYN:
                    args["days"] = {"$ref": "synthetic"}
            encoded.append({**c, "args": args})
        payload = {
            "generatedBy": "tests/run_tests.py --write-cases",
            "engine": "js/math.js",
            "datasets": {"synthetic": SYN},
            "cases": encoded,
        }
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"))
        print(f"wrote {path} with {len(CASES)} conformance cases")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
