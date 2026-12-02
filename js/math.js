/**
 * LiqRadar math engine — pure functions, no DOM, no dependencies.
 *
 * Everything here is unit-tested twice: by tests/engine.py (Python reference,
 * checked against independent root-finding and brute force) and by tests/index.html
 * (this file, run in the browser on the live deployment).
 *
 * Conventions
 * -----------
 * side: "long" | "short"
 * rates: plain fractions, so 0.0006 is 6 bps
 * mmr:   maintenance margin requirement as a fraction of current notional
 *        (the number a venue liquidates at, not the initial margin)
 * days:  candles as [date, open, high, low, close], oldest first
 */

/** Standard normal CDF (Abramowitz & Stegun 26.2.17, |err| < 7.5e-8). */
export function normalCdf(z) {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

/**
 * Liquidation price where remaining equity equals the maintenance requirement,
 * counting the opening fee (paid out of collateral at entry) and the closing fee
 * charged on the forced close.
 *
 *   long : P = entry * (1 - 1/L + f_open) / (1 - m - f_close)
 *   short: P = entry * (1 + 1/L - f_open) / (1 + m + f_close)
 *
 * This is the exact solution of equity(P) = requirement(P); the linear form
 * entry * (1 -/+ 1/L -/+ m + f) is its first-order approximation (see
 * liquidationPriceLinear). Returns null when no price liquidates the position
 * (verified inputs that make the requirement impossible to meet).
 */
export function liquidationPrice({
  entry,
  leverage,
  side = "long",
  mmr = 0,
  entryFeeRate = 0,
  exitFeeRate = 0,
}) {
  if (!isFinite(entry) || entry <= 0) return null;
  if (!isFinite(leverage) || leverage < 1) return null;
  if (!isFinite(mmr) || mmr < 0) return null;
  const m = mmr;
  const fo = entryFeeRate || 0;
  const fc = exitFeeRate || 0;
  if (side === "long") {
    const denom = 1 - m - fc;
    const numer = 1 - 1 / leverage + fo;
    if (denom <= 0 || numer <= 0) return null;
    return (entry * numer) / denom;
  }
  if (side === "short") {
    const denom = 1 + m + fc;
    const numer = 1 + 1 / leverage - fo;
    if (numer <= 0) return null;
    return (entry * numer) / denom;
  }
  throw new Error(`unknown side: ${side}`);
}

/** First-order approximation kept for comparison and for the deviation report. */
export function liquidationPriceLinear({
  entry,
  leverage,
  side = "long",
  mmr = 0,
  feeRate = 0,
}) {
  if (side === "long") return entry * (1 - 1 / leverage + mmr + feeRate);
  return entry * (1 + 1 / leverage - mmr - feeRate);
}

/** How far price has to move against the position before it is liquidated (fraction of entry). */
export function distanceToLiquidation({ entry, liquidation, side = "long" }) {
  if (liquidation == null || !isFinite(liquidation)) return null;
  const d = side === "long" ? (entry - liquidation) / entry : (liquidation - entry) / entry;
  return d;
}

/** Position size in base units and notional in quote units. */
export function positionSize({ entry, leverage, collateral }) {
  const notional = collateral * leverage;
  return { notional, size: notional / entry };
}

/** Price at which the position is liquidated for a given venue config. */
export function liquidationForVenue({ entry, leverage, side, collateral, venue }) {
  const fo = (venue.takerFeeBps ?? 0) / 10000;
  const fc = (venue.takerFeeBps ?? 0) / 10000;
  const m = venue.maintenanceMarginFraction;
  const liq = liquidationPrice({
    entry,
    leverage,
    side,
    mmr: m,
    entryFeeRate: fo,
    exitFeeRate: fc,
  });
  const distance = distanceToLiquidation({ entry, liquidation: liq, side });
  const { notional, size } = positionSize({ entry, leverage, collateral });
  const fees = notional * (fo + fc);
  const funding = venue.fundingRatePerHour != null ? notional * venue.fundingRatePerHour * 168 : null;
  return {
    venue: venue.slug,
    liquidation: liq,
    distance,
    notional,
    size,
    openFee: notional * fo,
    closeFee: notional * fc,
    sevenDayFees: fees,
    sevenDayFunding: funding,
    sevenDayCost: funding == null ? fees : fees + funding,
    costComplete: funding != null,
  };
}

/** Realised annualised volatility from the last `window` daily log returns. */
export function realizedVol(days, window = 30) {
  const closes = days.map((d) => d[4]).filter((c) => isFinite(c) && c > 0);
  if (closes.length < 3) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const tail = rets.slice(-window);
  if (tail.length < 2) return null;
  const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
  const variance = tail.reduce((a, b) => a + (b - mean) ** 2, 0) / (tail.length - 1);
  return Math.sqrt(variance) * Math.sqrt(365);
}

/**
 * Turn a close-only series into daily candles the excursion test can read.
 *
 * Coingecko serves a year of daily closes; it does not serve daily highs and lows for a year.
 * The close is used as open, high and low, so the frequency computed from the result is a
 * close-to-close frequency — the honest reading of a close-only source, and deliberately the
 * lower of the two numbers on the page. Input is [date, close] pairs, oldest first.
 */
export function candlesFromCloses(closes) {
  if (!Array.isArray(closes)) return [];
  const days = [];
  for (const row of closes) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const date = row[0];
    const close = Number(row[1]);
    if (!isFinite(close) || close <= 0) continue;
    days.push([String(date), close, close, close, close]);
  }
  return days;
}

/**
 * The adverse excursion of every completed window: for a long, how far the low
 * of the next `horizon` days fell below the day's close, as a fraction of that close.
 * Returns { values: number[], windows: [{ start, end, value }] } oldest first.
 */
export function adverseExcursions(days, { side = "long", horizon = 7 } = {}) {
  const values = [];
  const windows = [];
  for (let t = 0; t + horizon < days.length; t++) {
    const base = days[t][4];
    if (!isFinite(base) || base <= 0) continue;
    let extreme = side === "long" ? Infinity : -Infinity;
    for (let k = t + 1; k <= t + horizon; k++) {
      const candle = days[k];
      if (!candle) continue;
      const low = candle[3];
      const high = candle[2];
      if (side === "long") {
        if (isFinite(low) && low < extreme) extreme = low;
      } else if (isFinite(high) && high > extreme) extreme = high;
    }
    if (!isFinite(extreme)) continue;
    const value = side === "long" ? (base - extreme) / base : (extreme - base) / base;
    values.push(value);
    windows.push({ start: days[t][0], end: days[t + horizon][0], value });
  }
  return { values, windows };
}

export function quantile(sortedOrUnsorted, q) {
  const a = [...sortedOrUnsorted].sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = (a.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (a[base + 1] === undefined) return a[base];
  return a[base] + rest * (a[base + 1] - a[base]);
}

export function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Empirical probability that price travels at least `distance` against the
 * position within `horizon` days, measured on the historic daily candles.
 * This is a frequency in past data, not a forecast.
 */
export function empiricalProbability(days, { side = "long", distance, horizon = 7 } = {}) {
  if (distance == null || !isFinite(distance)) return null;
  const { values, windows } = adverseExcursions(days, { side, horizon });
  const total = values.length;
  if (!total) return null;
  let hits = 0;
  let worst = { value: -Infinity, start: null, end: null };
  for (let i = 0; i < total; i++) {
    if (values[i] >= distance) hits++;
    if (values[i] > worst.value) worst = { value: values[i], ...windows[i] };
  }
  const p25 = quantile(values, 0.25);
  const median = quantile(values, 0.5);
  const p75 = quantile(values, 0.75);
  return {
    probability: hits / total,
    hits,
    windows: total,
    horizon,
    mean: mean(values),
    median,
    p25,
    p75,
    worst,
    distance,
    values,
  };
}

/**
 * The same frequency test on closing prices only (no intraday lows/highs).
 * Used as a robustness check against the series a second data source reports,
 * and as the only option when a provider serves closes without OHLC.
 */
export function empiricalFromCloses(closes, { side = "long", distance, horizon = 7 } = {}) {
  if (distance == null || !isFinite(distance)) return null;
  const values = [];
  for (let t = 0; t + horizon < closes.length; t++) {
    const base = closes[t];
    if (!isFinite(base) || base <= 0) continue;
    let extreme = side === "long" ? Infinity : -Infinity;
    for (let k = t + 1; k <= t + horizon; k++) {
      const c = closes[k];
      if (!isFinite(c)) continue;
      if (side === "long" ? c < extreme : c > extreme) extreme = c;
    }
    if (!isFinite(extreme)) continue;
    values.push(side === "long" ? (base - extreme) / base : (extreme - base) / base);
  }
  if (!values.length) return null;
  const hits = values.filter((v) => v >= distance).length;
  return { probability: hits / values.length, hits, windows: values.length, distance, horizon };
}

/** Driftless GBM benchmark: probability of ever touching -distance within the horizon. */
export function gbmProbability({ distance, sigma, horizonDays = 7 }) {
  if (distance == null || !isFinite(distance)) return null;
  if (sigma == null || !isFinite(sigma)) return null;
  if (distance <= 0) return 1;
  if (sigma <= 0) return 0;
  const tau = horizonDays / 365;
  return Math.min(1, 2 * normalCdf(-distance / (sigma * Math.sqrt(tau))));
}

/** Risk band from an empirical probability. */
export function riskBand(p) {
  if (p == null || !isFinite(p)) return { key: "unknown", label: "No data", tone: "neutral" };
  if (p < 0.05) return { key: "low", label: "Low risk", tone: "low" };
  if (p < 0.15) return { key: "moderate", label: "Moderate", tone: "moderate" };
  if (p < 0.35) return { key: "high", label: "High risk", tone: "high" };
  return { key: "extreme", label: "Extreme", tone: "extreme" };
}

/** One sentence a trader can act on. */
export function verdictSentence({ asset, side, leverage, distance, probability, horizon }) {
  if (probability == null || distance == null)
    return "Not enough data to judge this position. Check the inputs.";
  const sideWord = side === "long" ? "long" : "short";
  const dir = side === "long" ? "down" : "up";
  if (distance <= 0)
    return `At ${leverage}× this ${sideWord} is liquidatable at its entry price: the maintenance margin plus fees already exceed your margin. Lower the leverage or add collateral.`;
  return `Your ${leverage}× ${sideWord} on ${asset} is liquidated if ${asset} moves ${dir} ${(
    distance * 100
  ).toFixed(1)}%. Over the last year, ${asset} moved that far against a ${sideWord} within ${horizon} days in ${
    Math.round(probability * 100)
  }% of ${horizon}-day windows.`;
}
