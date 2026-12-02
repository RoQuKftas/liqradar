import * as M from "./math.js";
import * as D from "./data.js";
import { drawHistogram, drawShareCard } from "./chart.js";

const state = {
  asset: "SOL",
  side: "long",
  leverage: 10,
  entry: null,
  collateral: 500,
  venue: "velocity",
  horizon: 7,
};

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

let VENUE_DATA = null;
let CANDLES = null;
let LIVE = {};
let PRICE = null;
let CG_CLOSES = null;
let CG_ERROR = null;
let LAST = null;

/* ------------------------------------------------------------------ formatting */

function fmtPrice(value) {
  if (value == null || !isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (abs >= 1) return value.toFixed(4);
  if (abs >= 0.01) return value.toFixed(5);
  if (abs >= 0.0001) return value.toFixed(7);
  return value.toFixed(10);
}

function fmtPct(value, digits = 1) {
  if (value == null || !isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

function fmtUsd(value) {
  if (value == null || !isFinite(value)) return "—";
  const digits = Math.abs(value) < 10 ? 2 : 0;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function roundPrice(value) {
  return Number(value.toPrecision(6));
}

function fmtCount(value) {
  return value == null ? "—" : value.toLocaleString("en-US");
}

/* ------------------------------------------------------------------ state + url */

function readUrl() {
  const params = new URLSearchParams(location.search);
  const num = (key, fallback) => {
    const v = Number(params.get(key));
    return isFinite(v) && v > 0 ? v : fallback;
  };
  if (params.get("asset")) state.asset = params.get("asset").toUpperCase();
  if (params.get("side") === "short" || params.get("side") === "long") state.side = params.get("side");
  state.leverage = num("lev", state.leverage);
  state.collateral = num("col", state.collateral);
  state.horizon = [1, 7, 30].includes(Number(params.get("h"))) ? Number(params.get("h")) : 7;
  if (params.get("venue")) state.venue = params.get("venue");
}

function writeUrl() {
  const params = new URLSearchParams();
  params.set("asset", state.asset);
  params.set("side", state.side);
  params.set("lev", String(state.leverage));
  if (state.entry) params.set("entry", String(state.entry));
  params.set("col", String(state.collateral));
  params.set("venue", state.venue);
  params.set("h", String(state.horizon));
  history.replaceState(null, "", `${location.pathname}?${params.toString()}${location.hash}`);
}

/* ------------------------------------------------------------------ boot */

async function boot() {
  readUrl();
  try {
    [VENUE_DATA, CANDLES] = await Promise.all([D.loadVenueData(), D.loadCandles()]);
  } catch (err) {
    setSource("Data failed to load: " + (err && err.message ? err.message : err), "down");
    $("#prob-caption").textContent = "The bundled dataset could not be loaded. Check your connection and reload.";
    return;
  }

  if (!CANDLES[state.asset]) state.asset = "SOL";
  if (!VENUE_DATA.venues.some((v) => v.slug === state.venue)) state.venue = "velocity";

  renderAssetChips();
  renderVenueSelect();
  syncControls();

  // live venue parameters (Phoenix, Pacifica) and a price, in parallel with the first paint
  render();
  const [liveResult] = await Promise.allSettled([D.fetchLiveVenueParams(VENUE_DATA.venues, VENUE_DATA.assets)]);
  if (liveResult.status === "fulfilled" && liveResult.value) LIVE = liveResult.value;
  render();
  updateSourcePill();

  refreshPrice(true);
  maybeCoingecko();
}

/* ------------------------------------------------------------------ controls */

function renderAssetChips() {
  const box = $("#asset-chips");
  box.replaceChildren();
  for (const asset of VENUE_DATA.assets) {
    const has = Boolean(CANDLES[asset.symbol]);
    const chip = el("button", "chip", asset.symbol);
    chip.type = "button";
    chip.setAttribute("role", "radio");
    chip.setAttribute("aria-checked", String(asset.symbol === state.asset));
    chip.dataset.asset = asset.symbol;
    chip.title = has
      ? `${asset.name} — 365 daily candles bundled`
      : `${asset.name} — no bundled candles, cannot judge`;
    if (!has) chip.disabled = true;
    chip.addEventListener("click", () => {
      state.asset = asset.symbol;
      state.entry = null;
      renderAssetChips();
      render();
      refreshPrice(true);
      maybeCoingecko();
    });
    box.append(chip);
  }
}

function renderVenueSelect() {
  const select = $("#venue");
  select.replaceChildren();
  for (const venue of VENUE_DATA.venues) {
    if (venue.perAsset && venue.perAsset[state.asset] && venue.perAsset[state.asset].listed === false) continue;
    const option = el("option", null, venue.name);
    option.value = venue.slug;
    select.append(option);
  }
  if (![...select.options].some((o) => o.value === state.venue)) {
    state.venue = select.options[0] ? select.options[0].value : "velocity";
  }
  select.value = state.venue;
}

function syncControls() {
  $("#leverage").value = String(state.leverage);
  $("#leverage-out").textContent = `${state.leverage}×`;
  $("#collateral").value = String(state.collateral);
  $("#entry").value = state.entry != null ? String(state.entry) : "";
  $("#horizon").value = String(state.horizon);
  for (const seg of document.querySelectorAll(".seg")) {
    const on = seg.dataset.side === state.side;
    seg.classList.toggle("is-on", on);
    seg.setAttribute("aria-checked", String(on));
  }
}

function bindControls() {
  $("#leverage").addEventListener("input", (e) => {
    state.leverage = Number(e.target.value);
    $("#leverage-out").textContent = `${state.leverage}×`;
    render();
  });
  $("#collateral").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.collateral = isFinite(v) && v > 0 ? v : 0;
    render();
  });
  $("#entry").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.entry = isFinite(v) && v > 0 ? v : null;
    render();
  });
  for (const seg of document.querySelectorAll(".seg")) {
    seg.addEventListener("click", () => {
      state.side = seg.dataset.side;
      syncControls();
      render();
    });
  }
  $("#venue").addEventListener("change", (e) => {
    state.venue = e.target.value;
    render();
  });
  $("#horizon").addEventListener("change", (e) => {
    state.horizon = Number(e.target.value);
    render();
  });
  $("#use-price").addEventListener("click", () => {
    if (PRICE && PRICE.price) {
      state.entry = roundPrice(PRICE.price);
      syncControls();
      render();
      toast(`${state.asset} price ${fmtPrice(state.entry)} placed as entry`);
    } else {
      toast("No live price yet — try again in a moment");
    }
  });
  $("#share-btn").addEventListener("click", saveCard);
  $("#compare-jump").addEventListener("click", () => document.querySelector("#compare").scrollIntoView({ behavior: "smooth" }));
  $("#cg-key").addEventListener("change", (e) => {
    D.setApiKey(e.target.value);
    CG_CLOSES = null;
    CG_ERROR = null;
    if (e.target.value) maybeCoingecko();
    else render();
  });
  window.addEventListener("resize", debounce(() => {
    if (LAST) drawEvidence(LAST);
  }, 180));
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/* ------------------------------------------------------------------ price */

async function refreshPrice(useForEntry) {
  const asset = VENUE_DATA.assets.find((a) => a.symbol === state.asset);
  $("#price-hint").textContent = `Fetching ${asset.symbol} price…`;
  PRICE = await D.spotPrice(asset);
  if (PRICE) {
    $("#price-hint").replaceChildren(
      document.createTextNode(`${asset.symbol} now ${fmtPrice(PRICE.price)} · `),
      el("strong", null, PRICE.source),
    );
    if (useForEntry && (state.entry == null || !$("#entry").dataset.touched)) {
      state.entry = roundPrice(PRICE.price);
      syncControls();
      render();
    }
  } else {
    $("#price-hint").textContent = `No live price reachable — type the entry price you used.`;
    if (state.entry == null && CANDLES[state.asset]) {
      const days = CANDLES[state.asset].days;
      state.entry = days[days.length - 1][4];
      syncControls();
      render();
    }
  }
  updateSourcePill();
}

function updateSourcePill() {
  const bits = [];
  bits.push(`candles: OKX ${CANDLES && CANDLES[state.asset] ? CANDLES[state.asset].to : ""}`.trim());
  const liveVenues = Object.entries(LIVE || {})
    .filter(([, v]) => v && !v.error)
    .map(([slug]) => slug);
  if (liveVenues.length) bits.push(`live: ${liveVenues.join(", ")}`);
  if (PRICE) bits.push(`price: ${PRICE.source}`);
  if (CG_CLOSES) bits.push("coingecko: on");
  const short = [
    CANDLES && CANDLES[state.asset] ? `OKX candles` : "no candles",
    liveVenues.length ? `${liveVenues.length} venues live` : "snapshot only",
    PRICE ? "live price" : "",
    CG_CLOSES ? "coingecko" : "",
  ].filter(Boolean).join(" · ");
  setSource(short, liveVenues.length ? "ok" : "stale", bits.join(" · "));
}

function setSource(text, tone, title) {
  $("#source-text").textContent = text;
  if (title) $("#source-pill").title = title;
  const pill = $("#source-pill");
  pill.classList.toggle("is-stale", tone === "stale");
  pill.classList.toggle("is-down", tone === "down");
}

/* ------------------------------------------------------------------ compute */

function venueRows() {
  if (!VENUE_DATA) return [];
  return VENUE_DATA.venues
    .map((v) => D.resolveVenue(v, state.asset, LIVE))
    .filter((v) => v.listed);
}

function compute() {
  const assetData = CANDLES[state.asset];
  const days = assetData ? assetData.days : null;
  const entry = state.entry;
  if (!days || !entry || state.collateral <= 0) return null;

  const rows = venueRows().map((venue) => {
    const calc = M.liquidationForVenue({
      entry,
      leverage: state.leverage,
      side: state.side,
      collateral: state.collateral,
      venue,
    });
    const prob = calc.distance == null
      ? null
      : M.empiricalProbability(days, { side: state.side, distance: calc.distance, horizon: state.horizon });
    const overLeverage = venue.maxLeverage != null && state.leverage > venue.maxLeverage;
    return { venue, calc, prob, overLeverage, band: M.riskBand(prob ? prob.probability : null) };
  });

  const verdictRow = rows.find((r) => r.venue.slug === state.venue) || rows[0] || null;
  const sigma = M.realizedVol(days, 30);
  const gbm = verdictRow && verdictRow.prob
    ? M.gbmProbability({ distance: verdictRow.calc.distance, sigma, horizonDays: state.horizon })
    : null;

  let cg = null;
  if (CG_CLOSES && verdictRow && verdictRow.calc.distance != null) {
    cg = M.empiricalFromCloses(CG_CLOSES.closes, {
      side: state.side,
      distance: verdictRow.calc.distance,
      horizon: state.horizon,
    });
  }

  return { assetData, days, entry, rows, verdictRow, sigma, gbm, cg, at: new Date() };
}

/* ------------------------------------------------------------------ render */

function render() {
  writeUrl();
  const result = compute();
  LAST = result;
  const app = $("#app");
  app.setAttribute("aria-busy", "false");

  if (!result) {
    $("#prob").textContent = "—";
    $("#verdict-line").textContent = state.entry
      ? "Set a collateral above zero to size the position."
      : "Enter the price you opened at, or press “Use live price”.";
    $("#risk-badge").textContent = "—";
    $("#risk-badge").removeAttribute("data-tone");
    $("#compare-body").replaceChildren();
    $("#callouts").replaceChildren();
    $("#sources").replaceChildren();
    return;
  }

  renderVerdict(result);
  renderCompare(result);
  renderEvidence(result);
  renderSources(result);
}

function renderVerdict(result) {
  const row = result.verdictRow;
  const p = row.prob ? row.prob.probability : null;
  const band = row.band;
  const v = row.venue;

  const alreadyLiquidatable = row.calc.distance != null && row.calc.distance <= 0;
  $("#prob").textContent = p == null ? "—" : String(Math.round(p * 100));
  $("#prob-caption").textContent = alreadyLiquidatable
    ? `liquidatable at its entry price on ${v.name}, so every past window counts as a hit — the leverage is above what this market's maintenance margin allows`
    : `chance ${state.asset} moved ${fmtPct(row.calc.distance)} against a ${state.side} within ${state.horizon} day${state.horizon > 1 ? "s" : ""} — ${row.prob ? row.prob.hits : 0} of ${row.prob ? row.prob.windows : 0} past windows`;
  const badge = $("#risk-badge");
  badge.textContent = band.label;
  badge.dataset.tone = band.tone;

  $("#verdict-eyebrow").textContent = `${state.asset} ${state.side} · ${state.leverage}× · ${v.name}`;
  $("#verdict-line").textContent = M.verdictSentence({
    asset: state.asset,
    side: state.side,
    leverage: state.leverage,
    distance: row.calc.distance,
    probability: p,
    horizon: state.horizon,
  });

  $("#liq-price").textContent = row.calc.liquidation == null ? "—" : fmtPrice(row.calc.liquidation);
  $("#liq-distance").textContent = row.calc.distance == null
    ? "—"
    : alreadyLiquidatable
      ? "at entry"
      : fmtPct(row.calc.distance);
  $("#notional").textContent = fmtUsd(row.calc.notional);
  $("#fee-cost").textContent = fmtUsd(row.calc.sevenDayFees);
  $("#funding-est").textContent = row.calc.sevenDayFunding == null
    ? "not published"
    : fmtUsd(row.calc.sevenDayFunding);
  const loss = Math.min(state.collateral, row.calc.distance > 0 ? state.collateral * state.leverage * row.calc.distance : state.collateral);
  $("#liquidation-loss").textContent = fmtUsd(loss);

  const statusWord = { live: "read live", documented: "from docs", range: "worst case of range", unverified: "unverified" };
  const overNote = row.overLeverage
    ? ` This venue caps leverage at ${row.venue.maxLeverage}× — the position as entered is not tradable there.`
    : "";
  $("#verdict-source").textContent =
    `${v.name}: maintenance margin ${fmtPct(v.maintenanceMarginFraction, 2)} (${statusWord[v.mmrStatus] || v.mmrStatus}), ` +
    `taker ${v.takerFeeBps} bps (${statusWord[v.feeStatus] || v.feeStatus}). ` +
    `Verdict computed on ${CANDLES[state.asset].days.length} daily candles, ${CANDLES[state.asset].from} to ${CANDLES[state.asset].to} (${CANDLES[state.asset].source}).` +
    overNote;
}

function renderCompare(result) {
  const costHead = $("#cost-head");
  if (costHead) costHead.textContent = `${state.horizon}-day cost`;
  const body = $("#compare-body");
  body.replaceChildren();
  const rows = [...result.rows].sort((a, b) => (b.calc.distance ?? -1) - (a.calc.distance ?? -1));
  const best = rows.find((r) => r.calc.distance != null);
  const cheapest = [...rows].sort((a, b) => a.calc.sevenDayCost - b.calc.sevenDayCost)[0];

  for (const row of rows) {
    const tr = el("tr");
    if (row.overLeverage) tr.className = "row-over";
    const nameCell = el("td");
    const nameWrap = el("div", "venue-name");
    const link = el("a", null, row.venue.name);
    link.href = row.venue.docsUrl;
    link.rel = "noreferrer";
    link.target = "_blank";
    const titleLine = el("div");
    titleLine.append(link);
    if (row.venue.slug === state.venue) titleLine.append(el("span", "row-tag", "verdict"));
    if (row === best) titleLine.append(el("span", "row-tag", "safest"));
    if (row === cheapest) titleLine.append(el("span", "row-tag", "cheapest"));
    nameWrap.append(titleLine);
    const sub = el("span", "sub", row.venue.formerly ? `formerly ${row.venue.formerly}` : row.venue.marginMode || "");
    nameWrap.append(sub);
    if (row.overLeverage) {
      nameWrap.append(el("span", "pill over", `over ${row.venue.maxLeverage}× max`));
    }
    nameCell.append(nameWrap);
    tr.append(nameCell);

    tr.append(el("td", null, row.calc.liquidation == null ? "—" : fmtPrice(row.calc.liquidation)));
    tr.append(el("td", null, row.calc.distance == null ? "—" : row.calc.distance <= 0 ? "at entry" : fmtPct(row.calc.distance)));

    const mmrCell = el("td", null, fmtPct(row.venue.maintenanceMarginFraction, 2));
    const mmrPill = el("span", `pill ${row.venue.mmrStatus}`, row.venue.mmrStatus);
    mmrCell.append(mmrPill);
    tr.append(mmrCell);

    tr.append(el("td", null, `${row.venue.takerFeeBps} bps`));

    const costCell = el("td", null, fmtUsd(row.calc.sevenDayCost));
    if (!row.calc.costComplete) costCell.title = "Fees only: this venue's funding rate is not published in a machine-readable form";
    tr.append(costCell);

    const readCell = el("td");
    const p = row.prob ? row.prob.probability : null;
    readCell.append(el("span", `pill ${row.band.tone === "neutral" ? "" : row.band.tone}`, p == null ? "no data" : `${Math.round(p * 100)}%`));
    tr.append(readCell);

    body.append(tr);
  }

  const notes = $("#compare-legend");
  notes.replaceChildren();
  for (const status of ["live", "documented", "range", "unverified"]) {
    const span = el("span");
    const dot = el("i");
    dot.style.background = { live: "var(--low)", documented: "var(--ink-3)", range: "var(--high)", unverified: "var(--moderate)" }[status];
    span.append(dot, document.createTextNode(status));
    notes.append(span);
  }

  const callouts = $("#callouts");
  callouts.replaceChildren();
  if (best && rows.length > 1) {
    const worst = rows[rows.length - 1];
    const pBest = best.prob ? best.prob.probability : null;
    const pWorst = worst.prob ? worst.prob.probability : null;
    const card = el("div", "callout");
    card.innerHTML = `<b>${best.venue.name}</b> keeps you furthest from liquidation here: ${fmtPct(best.calc.distance)} away versus ${fmtPct(worst.calc.distance)} at ${worst.venue.name}. ` +
      (pBest != null && pWorst != null ? `In past-year terms that is ${Math.round(pBest * 100)}% versus ${Math.round(pWorst * 100)}% over ${state.horizon} days.` : "");
    callouts.append(card);
  }
  if (cheapest) {
    const card = el("div", "callout");
    card.innerHTML = `<b>${cheapest.venue.name}</b> is the cheapest route on fees for this size: ${fmtUsd(cheapest.calc.sevenDayFees)} round trip` +
      (cheapest.calc.sevenDayFunding != null ? ` plus ${fmtUsd(cheapest.calc.sevenDayFunding)} of measured funding` : "") + ".";
    callouts.append(card);
  }
  const caveat = el("div", "callout");
  const v = result.verdictRow.venue;
  caveat.innerHTML = `<b>Read the venue's own caveat:</b> ${v.caveats && v.caveats[0] ? v.caveats[0] : "no additional caveat was published for this market."}`;
  callouts.append(caveat);
}

function renderEvidence(result) {
  const row = result.verdictRow;
  const prob = row.prob;
  const h = state.horizon;
  $("#evidence-horizon").textContent = String(h);
  $("#win-count").textContent = prob ? fmtCount(prob.windows) : "—";
  $("#win-hits").textContent = prob ? fmtCount(prob.hits) : "—";
  $("#med-move").textContent = prob ? fmtPct(prob.median, 2) : "—";
  $("#worst-move").textContent = prob ? `${fmtPct(prob.worst.value, 1)} (${prob.worst.start})` : "—";

  $("#model-emp").textContent = prob ? fmtPct(prob.probability) : "—";
  $("#model-gbm").textContent = result.gbm == null ? "—" : fmtPct(result.gbm);
  $("#model-cg").textContent = result.cg ? fmtPct(result.cg.probability) : CG_ERROR ? "error" : "add key";

  const sigma = result.sigma;
  $("#model-note").textContent =
    `Gaussian benchmark uses the last 30 days of realised volatility (annualised σ ${sigma == null ? "—" : fmtPct(sigma)}) and no drift: 2·Φ(−d / σ√T). ` +
    `It is shown because it is what most calculators assume — the gap between the two columns is the part of risk that model leaves out.` +
    (CG_ERROR ? ` Coingecko: ${CG_ERROR}.` : "");

  if (prob) {
    drawHistogram($("#histogram"), {
      values: prob.values,
      distance: row.calc.distance,
      horizon: h,
      label: `${result.assetData.symbol} · ${prob.windows} windows · ${h}-day adverse move (${result.assetData.source} daily candles)`,
    });
    $("#chart-caption").textContent =
      `Each bar counts completed ${h}-day windows ending between ${result.assetData.from} and ${result.assetData.to} in which price moved that far against a ${state.side}. ` +
      `Red bars are the windows that would have liquidated this position at ${row.venue.name}.`;
  }
}

function renderSources(result) {
  const box = $("#sources");
  box.replaceChildren();

  const dataset = el("div", "src-venue");
  const h4 = el("h4", null, `Bundled candles · ${result.assetData.symbol}`);
  h4.append(el("span", "pill live", "bundled"));
  dataset.append(h4);
  dataset.append(el("p", "micro", `${result.assetData.days.length} daily candles from ${result.assetData.source}, ${result.assetData.from} to ${result.assetData.to}, fetched ${result.assetData.fetchedAt}. Regenerate with scripts/fetch_candles.py; the app never needs a key for this.`));
  const dsLink = el("a", null, "OKX v5 market candles");
  dsLink.href = "https://www.okx.com/docs-v5/en/#rest-api-market-data-get-candles";
  dsLink.target = "_blank";
  dsLink.rel = "noreferrer";
  dataset.append(dsLink);
  box.append(dataset);

  for (const row of result.rows) {
    const wrap = el("div", "src-venue");
    const head = el("h4", null, row.venue.name);
    head.append(el("span", `pill ${row.venue.mmrStatus}`, `margin ${row.venue.mmrStatus}`));
    head.append(el("span", `pill ${row.venue.feeStatus}`, `fee ${row.venue.feeStatus}`));
    if (row.venue.liveAt) head.append(el("span", "pill live", `live ${new Date(row.venue.liveAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`));
    wrap.append(head);
    wrap.append(el("p", "micro", `${row.venue.mmrNote} ${row.venue.feeNote} ${row.venue.liquidationNote}`));
    const venueCitations = (VENUE_DATA.venues.find((v) => v.slug === row.venue.slug) || {}).citations || [];
    const list = el("ul");
    for (const citation of venueCitations) {
      const li = el("li");
      const a = el("a", null, citation.field);
      a.href = citation.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      li.append(a, document.createTextNode(` — “${citation.quote}”`));
      list.append(li);
    }
    wrap.append(list);
    for (const caveat of row.venue.caveats || []) {
      wrap.append(el("p", "micro", `Note: ${caveat}`));
    }
    box.append(wrap);
  }

  if (CG_CLOSES || CG_ERROR) {
    const wrap = el("div", "src-venue");
    const head = el("h4", null, "Coingecko cross-check");
    head.append(el("span", `pill ${CG_ERROR ? "unverified" : "live"}`, CG_ERROR ? "error" : "live"));
    wrap.append(head);
    wrap.append(el("p", "micro", CG_ERROR
      ? `Coingecko request failed: ${CG_ERROR}. The bundled series still answers.`
      : `365 daily closes from Coingecko (${new Date(CG_CLOSES.at).toLocaleString("en-GB")}), used to re-run the frequency test on closing prices only. Endpoint: ${CG_CLOSES.endpoint}`));
    box.append(wrap);
  }
}

/* ------------------------------------------------------------------ share card */

function saveCard() {
  if (!LAST || !LAST.verdictRow) {
    toast("No verdict to save yet");
    return;
  }
  const row = LAST.verdictRow;
  const p = row.prob ? row.prob.probability : 0;
  const canvas = document.createElement("canvas");
  drawShareCard(canvas, {
    asset: state.asset,
    leverage: state.leverage,
    side: state.side,
    entryLabel: fmtPrice(state.entry),
    collateralLabel: fmtUsd(state.collateral),
    venueName: row.venue.name,
    probPct: Math.round(p * 100),
    distancePct: row.calc.distance == null ? "?" : (row.calc.distance * 100).toFixed(1),
    horizon: state.horizon,
    windows: row.prob ? row.prob.windows : 0,
    liqLabel: row.calc.liquidation == null ? "—" : fmtPrice(row.calc.liquidation),
    footnote: `Past-year frequency from ${LAST.assetData.source} daily candles · ${LAST.assetData.from} to ${LAST.assetData.to}`,
  });
  canvas.toBlob((blob) => {
    if (!blob) {
      toast("Could not render the card in this browser");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `liqradar-${state.asset}-${state.leverage}x-${state.side}-${state.horizon}d.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("Result card saved to your downloads");
  }, "image/png");
}

/* ------------------------------------------------------------------ coingecko */

async function maybeCoingecko() {
  const key = D.getApiKey();
  $("#cg-key").value = key;
  if (!key) {
    CG_CLOSES = null;
    CG_ERROR = null;
    render();
    return;
  }
  const asset = VENUE_DATA.assets.find((a) => a.symbol === state.asset);
  try {
    CG_CLOSES = await D.coingeckoCloses(asset, key);
    CG_ERROR = null;
  } catch (err) {
    CG_CLOSES = null;
    CG_ERROR = err && err.message ? err.message : String(err);
  }
  updateSourcePill();
  render();
}

/* ------------------------------------------------------------------ misc */

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("is-on");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("is-on"), 2600);
}

$("#entry").addEventListener("input", () => {
  $("#entry").dataset.touched = "1";
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {
      /* offline caching is an optimisation, never a requirement */
    });
  });
}

bindControls();
boot();
