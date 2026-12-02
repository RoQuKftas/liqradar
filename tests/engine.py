"""Python reference implementation of the LiqRadar engine (mirror of js/math.js).

Kept deliberately independent of the JavaScript: the test suite checks this
implementation against root-finding and brute force, then tests/cases.json carries
its results to the browser so both runtimes are held to the same numbers.
"""
import math


def normal_cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def liquidation_price(entry, leverage, side="long", mmr=0.0, entry_fee_rate=0.0, exit_fee_rate=0.0):
    if entry is None or not math.isfinite(entry) or entry <= 0:
        return None
    if leverage is None or not math.isfinite(leverage) or leverage < 1:
        return None
    if mmr is None or not math.isfinite(mmr) or mmr < 0:
        return None
    m, fo, fc = mmr, entry_fee_rate or 0.0, exit_fee_rate or 0.0
    if side == "long":
        denom = 1 - m - fc
        numer = 1 - 1 / leverage + fo
        if denom <= 0 or numer <= 0:
            return None
        return entry * numer / denom
    if side == "short":
        denom = 1 + m + fc
        numer = 1 + 1 / leverage - fo
        if numer <= 0:
            return None
        return entry * numer / denom
    raise ValueError(f"unknown side: {side}")


def liquidation_price_linear(entry, leverage, side="long", mmr=0.0, fee_rate=0.0):
    if side == "long":
        return entry * (1 - 1 / leverage + mmr + fee_rate)
    return entry * (1 + 1 / leverage - mmr - fee_rate)


def distance_to_liquidation(entry, liquidation, side="long"):
    if liquidation is None or not math.isfinite(liquidation):
        return None
    return (entry - liquidation) / entry if side == "long" else (liquidation - entry) / entry


def position_size(entry, leverage, collateral):
    notional = collateral * leverage
    return {"notional": notional, "size": notional / entry}


def equity_at(price, entry, leverage, collateral, side="long", entry_fee_rate=0.0):
    """Account equity left at `price`, open fee already paid."""
    notional = collateral * leverage
    size = notional / entry
    eff_collateral = collateral * (1 - entry_fee_rate * leverage)
    move = price - entry if side == "long" else entry - price
    return eff_collateral + size * move


def requirement_at(price, entry, leverage, collateral, mmr=0.0, exit_fee_rate=0.0):
    notional = collateral * leverage
    size = notional / entry
    return (mmr + exit_fee_rate) * size * price


def liquidation_by_bisection(entry, leverage, side="long", mmr=0.0, entry_fee_rate=0.0,
                             exit_fee_rate=0.0, collateral=1000.0):
    """Independent solver: bisect equity(P) - requirement(P) = 0 in price space."""
    def f(p):
        return equity_at(p, entry, leverage, collateral, side, entry_fee_rate) - requirement_at(
            p, entry, leverage, collateral, mmr, exit_fee_rate)

    # long: f increases with price, bracket [0, entry]; short: f decreases, bracket [entry, 50*entry]
    if side == "long":
        lo, hi = 0.0, entry
        if f(lo) >= 0:
            return None  # never liquidated: equity stays above the requirement even at zero
        if f(hi) <= 0:
            return entry  # already liquidatable at the entry price
        for _ in range(300):
            mid = (lo + hi) / 2
            if f(mid) > 0:
                hi = mid
            else:
                lo = mid
        return (lo + hi) / 2
    lo, hi = entry, entry * 50
    if f(hi) >= 0:
        return None
    if f(lo) <= 0:
        return entry
    for _ in range(300):
        mid = (lo + hi) / 2
        if f(mid) > 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def realized_vol(days, window=30):
    closes = [d[4] for d in days if d[4] is not None and math.isfinite(d[4]) and d[4] > 0]
    if len(closes) < 3:
        return None
    rets = [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes))]
    tail = rets[-window:]
    if len(tail) < 2:
        return None
    mean_ = sum(tail) / len(tail)
    var = sum((r - mean_) ** 2 for r in tail) / (len(tail) - 1)
    return math.sqrt(var) * math.sqrt(365)


def adverse_excursions(days, side="long", horizon=7):
    values, windows = [], []
    for t in range(len(days) - horizon):
        base = days[t][4]
        if base is None or not math.isfinite(base) or base <= 0:
            continue
        extreme = math.inf if side == "long" else -math.inf
        for k in range(t + 1, t + horizon + 1):
            candle = days[k]
            if candle is None:
                continue
            if side == "long":
                if candle[3] is not None and candle[3] < extreme:
                    extreme = candle[3]
            else:
                if candle[2] is not None and candle[2] > extreme:
                    extreme = candle[2]
        if not math.isfinite(extreme):
            continue
        value = (base - extreme) / base if side == "long" else (extreme - base) / base
        values.append(value)
        windows.append({"start": days[t][0], "end": days[t + horizon][0], "value": value})
    return {"values": values, "windows": windows}


def empirical_probability(days, side="long", distance=None, horizon=7):
    if distance is None or not math.isfinite(distance):
        return None
    exc = adverse_excursions(days, side=side, horizon=horizon)
    values = exc["values"]
    total = len(values)
    if not total:
        return None
    hits = sum(1 for v in values if v >= distance)
    worst_i = max(range(total), key=lambda i: values[i])
    s = sorted(values)
    def q(p):
        pos = (len(s) - 1) * p
        b = math.floor(pos)
        rest = pos - b
        if b + 1 >= len(s):
            return s[b]
        return s[b] + rest * (s[b + 1] - s[b])
    return {
        "probability": hits / total,
        "hits": hits,
        "windows": total,
        "horizon": horizon,
        "mean": sum(values) / total,
        "median": q(0.5),
        "p25": q(0.25),
        "p75": q(0.75),
        "worst": {"value": values[worst_i], "start": exc["windows"][worst_i]["start"],
                  "end": exc["windows"][worst_i]["end"]},
        "distance": distance,
    }


def gbm_probability(distance, sigma, horizon_days=7):
    if distance is None or not math.isfinite(distance):
        return None
    if sigma is None or not math.isfinite(sigma):
        return None
    if distance <= 0:
        return 1.0
    if sigma <= 0:
        return 0.0
    tau = horizon_days / 365
    return min(1.0, 2 * normal_cdf(-distance / (sigma * math.sqrt(tau))))


def risk_band(p):
    if p is None or not math.isfinite(p):
        return {"key": "unknown", "label": "No data", "tone": "neutral"}
    if p < 0.05:
        return {"key": "low", "label": "Low risk", "tone": "low"}
    if p < 0.15:
        return {"key": "moderate", "label": "Moderate", "tone": "moderate"}
    if p < 0.35:
        return {"key": "high", "label": "High risk", "tone": "high"}
    return {"key": "extreme", "label": "Extreme", "tone": "extreme"}


def liquidation_for_venue(entry, leverage, side, collateral, venue):
    fo = (venue.get("takerFeeBps") or 0) / 10000
    fc = fo
    m = venue["maintenanceMarginFraction"]
    liq = liquidation_price(entry, leverage, side, m, fo, fc)
    distance = distance_to_liquidation(entry, liq, side)
    ps = position_size(entry, leverage, collateral)
    notional = ps["notional"]
    fees = notional * (fo + fc)
    rate = venue.get("fundingRatePerHour")
    funding = None if rate is None else notional * rate * 168
    return {
        "venue": venue.get("slug"),
        "liquidation": liq,
        "distance": distance,
        "notional": notional,
        "openFee": notional * fo,
        "closeFee": notional * fc,
        "sevenDayFees": fees,
        "sevenDayFunding": funding,
        "sevenDayCost": fees if funding is None else fees + funding,
        "costComplete": funding is not None,
    }


def candles_from_closes(closes):
    """Close-only series -> daily candles (open = high = low = close), as js/math.js does."""
    days = []
    for row in closes or []:
        if not isinstance(row, (list, tuple)) or len(row) < 2:
            continue
        try:
            close = float(row[1])
        except (TypeError, ValueError):
            continue
        if not math.isfinite(close) or close <= 0:
            continue
        days.append([str(row[0]), close, close, close, close])
    return days


def empirical_from_closes(closes, side="long", distance=None, horizon=7):
    if distance is None or not math.isfinite(distance):
        return None
    values = []
    for t in range(len(closes) - horizon):
        base = closes[t]
        if base is None or not math.isfinite(base) or base <= 0:
            continue
        extreme = math.inf if side == "long" else -math.inf
        for k in range(t + 1, t + horizon + 1):
            c = closes[k]
            if c is None or not math.isfinite(c):
                continue
            if (c < extreme) if side == "long" else (c > extreme):
                extreme = c
        if not math.isfinite(extreme):
            continue
        values.append((base - extreme) / base if side == "long" else (extreme - base) / base)
    if not values:
        return None
    hits = sum(1 for v in values if v >= distance)
    return {"probability": hits / len(values), "hits": hits, "windows": len(values),
            "distance": distance, "horizon": horizon}
