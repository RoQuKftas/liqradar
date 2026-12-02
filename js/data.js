/**
 * LiqRadar data layer.
 *
 * Three sources, each with a fallback so the page always renders something true:
 *   1. Bundled 365-day OHLCV (js/data/candles.json, built by scripts/fetch_candles.py from OKX).
 *   2. Live venue parameters: Phoenix and Pacifica publish their own market parameters over
 *      a public, CORS-open API. Read on load, cached 5 minutes, snapshot in venues.json on failure.
 *   3. Prices: Jupiter Price API v3 for Solana mints, then OKX, then Coinbase.
 *   Coingecko is the optional fourth: with a key, it supplies the live price and a 365-day
 *   close series used as an independent robustness check on the probability.
 */

const BUNDLED_CANDLES = "js/data/candles.json";
const VENUES = "js/data/venues.json";
const LS = {
  price: "liqradar.price.",
  liveVenues: "liqradar.venues.live",
  cg: "liqradar.cg.",
  key: "liqradar.coingeckoKey",
};

function nowMs() {
  return Date.now();
}

function lsGet(key, ttlMs) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (ttlMs != null && nowMs() - parsed.at > ttlMs) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ at: nowMs(), value }));
  } catch {
    /* private mode, quota: fine, we just lose the cache */
  }
}

export function getApiKey() {
  try {
    return localStorage.getItem(LS.key) || "";
  } catch {
    return "";
  }
}

export function setApiKey(key) {
  try {
    if (key) localStorage.setItem(LS.key, key.trim());
    else localStorage.removeItem(LS.key);
  } catch {
    /* ignore */
  }
}

async function getJSON(url, { timeoutMs = 9000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function loadVenueData() {
  const cached = lsGet(VENUES, null);
  if (cached) return cached;
  const data = await getJSON(VENUES);
  lsSet(VENUES, data);
  return data;
}

export async function loadCandles() {
  const cached = lsGet(BUNDLED_CANDLES, 1000 * 60 * 60 * 24 * 7);
  if (cached) return cached;
  const data = await getJSON(BUNDLED_CANDLES);
  lsSet(BUNDLED_CANDLES, data);
  return data;
}

/** Merge a venue's documented numbers with any live per-symbol parameters. */
export function resolveVenue(venue, assetSymbol, live) {
  const per = (venue.perAsset && venue.perAsset[assetSymbol]) || {};
  const liveRow = live && live[venue.slug] && live[venue.slug][assetSymbol];
  const base = {
    slug: venue.slug,
    name: venue.name,
    docsUrl: venue.docsUrl,
    appUrl: venue.appUrl,
    takerFeeBps: venue.takerFeeBps,
    makerFeeBps: venue.makerFeeBps,
    feeStatus: venue.feeStatus,
    feeNote: venue.feeNote,
    maxLeverage: venue.maxLeverage,
    maintenanceMarginFraction: venue.maintenanceMarginFraction,
    mmrStatus: venue.mmrStatus,
    mmrNote: venue.mmrNote,
    liquidationModel: venue.liquidationModel,
    liquidationFeePct: venue.liquidationFeePct,
    liquidationNote: venue.liquidationNote,
    fundingPeriodHours: venue.fundingPeriodHours,
    fundingNote: venue.fundingNote,
    marginMode: venue.marginMode,
    caveats: venue.caveats || [],
    listed: true,
    liveAt: null,
  };
  const merged = { ...base, ...per };
  if (liveRow) {
    if (liveRow.maxLeverage != null && merged.liquidationModel !== "all-collateral") {
      merged.maxLeverage = liveRow.maxLeverage;
      merged.maintenanceMarginFraction = liveRow.maintenanceFactor
        ? liveRow.maintenanceFactor / liveRow.maxLeverage
        : 0.5 / liveRow.maxLeverage;
      merged.mmrStatus = "live";
    }
    if (liveRow.takerFeeBps != null) {
      merged.takerFeeBps = liveRow.takerFeeBps;
      merged.feeStatus = "live";
    }
    if (liveRow.makerFeeBps != null) merged.makerFeeBps = liveRow.makerFeeBps;
    if (liveRow.fundingRatePerHour != null) merged.fundingRatePerHour = liveRow.fundingRatePerHour;
    merged.liveAt = liveRow.at;
  }
  if (merged.maintenanceMarginFraction == null) merged.listed = false;
  return merged;
}

/* ------------------------------------------------------------------ live venue parameters */

function phoenixRow(market) {
  const tier = (market.leverageTiers || []).find((t) => t.maxLeverage > 1) || {};
  const maxLeverage = tier.maxLeverage || null;
  const factor = market.riskFactors ? market.riskFactors.maintenanceBps / 10000 : null;
  return {
    maxLeverage,
    maintenanceFactor: factor,
    takerFeeBps: market.takerFee != null ? market.takerFee * 10000 : null,
    makerFeeBps: market.makerFee != null ? market.makerFee * 10000 : null,
    at: new Date().toISOString(),
  };
}

export async function fetchLiveVenueParams(venues, assets) {
  const cached = lsGet(LS.liveVenues, 1000 * 60 * 5);
  if (cached) return cached;
  const out = {};
  const jobs = venues
    .filter((v) => v.liveApi)
    .map(async (venue) => {
      try {
        const rows = {};
        if (venue.liveApi.type === "phoenix-markets") {
          const list = await getJSON(venue.liveApi.url);
          for (const asset of assets) {
            const symbol = venue.liveApi.symbolMap[asset.symbol];
            if (!symbol) continue;
            const market = list.find((m) => m.symbol === symbol);
            if (market) rows[asset.symbol] = phoenixRow(market);
          }
        } else if (venue.liveApi.type === "pacifica-info") {
          const body = await getJSON(venue.liveApi.url);
          const list = body.data || [];
          for (const asset of assets) {
            const symbol = venue.liveApi.symbolMap[asset.symbol];
            if (!symbol) continue;
            const market = list.find((m) => m.symbol === symbol);
            if (!market) continue;
            rows[asset.symbol] = {
              maxLeverage: market.max_leverage,
              fundingRatePerHour: market.funding_rate != null ? Number(market.funding_rate) : null,
              at: new Date().toISOString(),
            };
          }
        }
        if (Object.keys(rows).length) out[venue.slug] = rows;
      } catch (err) {
        out[venue.slug] = { error: String(err && err.message ? err.message : err) };
      }
    });
  await Promise.all(jobs);
  if (Object.keys(out).some((k) => out[k] && !out[k].error)) lsSet(LS.liveVenues, out);
  return out;
}

/* -------------------------------------------------------------------------- prices */

const JUPITER_PRICE = "https://api.jup.ag/price/v3?ids=";
const OKX_TICKER = "https://www.okx.com/api/v5/market/ticker?instId=";
const COINBASE_TICKER = "https://api.exchange.coinbase.com/products/";

async function jupiterPrice(mint) {
  const body = await getJSON(JUPITER_PRICE + mint, { timeoutMs: 6000 });
  const row = body[mint];
  if (!row || !row.usdPrice) throw new Error("no jupiter price");
  return { price: Number(row.usdPrice), source: "Jupiter Price API v3" };
}

async function okxPrice(symbol) {
  const body = await getJSON(OKX_TICKER + `${symbol}-USDT`, { timeoutMs: 6000 });
  const row = body && body.data && body.data[0];
  if (!row) throw new Error("no okx price");
  return { price: Number(row.last), source: "OKX ticker" };
}

async function coinbasePrice(symbol) {
  const body = await getJSON(COINBASE_TICKER + `${symbol}-USD/ticker`, { timeoutMs: 6000 });
  if (!body || !body.price) throw new Error("no coinbase price");
  return { price: Number(body.price), source: "Coinbase ticker" };
}

/** Best available spot price for one asset, with the source that answered. */
export async function spotPrice(asset) {
  const cacheKey = LS.price + asset.symbol;
  const cached = lsGet(cacheKey, 1000 * 60);
  if (cached) return cached;
  const attempts = [];
  if (asset.jupiterMint) attempts.push(() => jupiterPrice(asset.jupiterMint));
  attempts.push(() => okxPrice(asset.symbol));
  attempts.push(() => coinbasePrice(asset.symbol));
  for (const attempt of attempts) {
    try {
      const got = await attempt();
      if (got.price > 0) {
        const value = { ...got, at: new Date().toISOString() };
        lsSet(cacheKey, value);
        return value;
      }
    } catch {
      /* try the next source */
    }
  }
  return null;
}

/* ----------------------------------------------------------------------- coingecko */

const CG = "https://api.coingecko.com/api/v3";

function cgHeaders(key) {
  return key && key.startsWith("CG-") ? { "x-cg-demo-api-key": key } : {};
}

async function cgJSON(path, key, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(CG + path, {
      signal: controller.signal,
      headers: { accept: "application/json", ...cgHeaders(key) },
    });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Live price from Coingecko for the assets we cover. */
export async function coingeckoPrices(assets, key) {
  const ids = assets.map((a) => a.coingeckoId).join(",");
  const cached = lsGet(LS.cg + "prices." + ids, 1000 * 60);
  if (cached) return cached;
  const body = await cgJSON(`/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`, key);
  const value = { at: new Date().toISOString() };
  for (const asset of assets) {
    const row = body[asset.coingeckoId];
    if (row) value[asset.symbol] = { price: row.usd, change24h: row.usd_24h_change };
  }
  lsSet(LS.cg + "prices." + ids, value);
  return value;
}

/** 365 daily closes from Coingecko: the robustness check on the bundled OHLC series. */
export async function coingeckoCloses(asset, key) {
  const cacheKey = LS.cg + "closes." + asset.symbol;
  const cached = lsGet(cacheKey, 1000 * 60 * 60 * 12);
  if (cached) return cached;
  const body = await cgJSON(
    `/coins/${asset.coingeckoId}/market_chart?vs_currency=usd&days=365&interval=daily`,
    key,
    12000,
  );
  if (!body || !Array.isArray(body.prices)) throw new Error("coingecko: no prices");
  const closes = body.prices.map((p) => p[1]).filter((v) => isFinite(v) && v > 0);
  if (closes.length < 60) throw new Error("coingecko: too few points");
  const value = { closes, at: new Date().toISOString(), endpoint: `/coins/${asset.coingeckoId}/market_chart?days=365&interval=daily` };
  lsSet(cacheKey, value);
  return value;
}

export { lsGet, lsSet };
