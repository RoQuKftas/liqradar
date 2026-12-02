/** Lightweight canvas histogram: the past year's adverse moves, with your liquidation distance as a line. */

const COLORS = {
  ink: "#e9eef6",
  ink2: "#a8b6c8",
  ink3: "#6d7d92",
  line: "#1b2635",
  grid: "#141d29",
  safe: "#3ce0c0",
  hit: "#ff5f5f",
  accent: "#3ce0c0",
};

function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = Math.round(cssW * 0.5);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.height = cssH + "px";
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h: cssH };
}

export function drawHistogram(canvas, { values, distance, horizon, label }) {
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 46, r: 16, t: 26, b: 40 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  if (!values || !values.length) {
    ctx.fillStyle = COLORS.ink3;
    ctx.font = "13px ui-monospace, monospace";
    ctx.fillText("No candle data for this asset.", pad.l, pad.t + 20);
    return;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const p99 = sorted[Math.floor((sorted.length - 1) * 0.99)];
  const max = Math.max(p99 || 0, (distance || 0) * 1.15, 0.02);
  const min = Math.min(0, sorted[0]);
  const bins = 30;
  const counts = new Array(bins).fill(0);
  const span = max - min || 1;
  for (const v of values) {
    const i = Math.min(bins - 1, Math.max(0, Math.floor(((v - min) / span) * bins)));
    counts[i]++;
  }
  const maxCount = Math.max(...counts, 1);

  const x = (v) => pad.l + ((v - min) / span) * plotW;
  const y = (c) => pad.t + plotH - (c / maxCount) * plotH;

  // grid + y labels
  ctx.strokeStyle = COLORS.grid;
  ctx.fillStyle = COLORS.ink3;
  ctx.font = "11px ui-monospace, monospace";
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const cy = pad.t + (plotH / 4) * g;
    ctx.beginPath();
    ctx.moveTo(pad.l, cy);
    ctx.lineTo(pad.l + plotW, cy);
    ctx.stroke();
    const val = Math.round(maxCount * (1 - g / 4));
    ctx.fillText(String(val), 8, cy + 4);
  }

  // bars
  for (let i = 0; i < bins; i++) {
    if (!counts[i]) continue;
    const binStart = min + (span * i) / bins;
    const binEnd = min + (span * (i + 1)) / bins;
    const hit = binStart >= (distance || Infinity);
    const bx = x(binStart) + 1;
    const bw = Math.max(1.5, x(binEnd) - x(binStart) - 2);
    const by = y(counts[i]);
    ctx.fillStyle = hit ? "rgba(255,95,95,0.78)" : "rgba(60,224,192,0.42)";
    ctx.fillRect(bx, by, bw, pad.t + plotH - by);
  }

  // x axis ticks
  ctx.fillStyle = COLORS.ink3;
  ctx.textAlign = "center";
  const ticks = 6;
  for (let i = 0; i <= ticks; i++) {
    const v = min + (span * i) / ticks;
    ctx.fillText(`${(v * 100).toFixed(v * 100 < 1 ? 2 : 1)}%`, x(v), pad.t + plotH + 16);
  }
  ctx.textAlign = "left";

  // liquidation line
  if (distance != null && isFinite(distance)) {
    const dx = x(Math.min(distance, max));
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(dx, pad.t - 8);
    ctx.lineTo(dx, pad.t + plotH);
    ctx.stroke();
    ctx.restore();
    const tag = `you: ${(distance * 100).toFixed(1)}%`;
    ctx.font = "600 11px ui-monospace, monospace";
    const tw = ctx.measureText(tag).width;
    const tx = Math.min(dx + 7, pad.l + plotW - tw - 6);
    const ty = pad.t + 16;
    ctx.fillStyle = "rgba(6,10,18,0.86)";
    ctx.fillRect(tx - 3, ty - 11, tw + 6, 15);
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(tag, tx, ty);
  }

  // caption inside canvas (top-left)
  ctx.fillStyle = COLORS.ink2;
  ctx.font = "11px ui-monospace, monospace";
  ctx.fillText(label || `${values.length} windows · ${horizon}-day adverse move`, pad.l, 14);
}

export function drawShareCard(canvas, data) {
  const w = 1200;
  const h = 630;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#071019");
  g.addColorStop(0.55, "#060a12");
  g.addColorStop(1, "#0b1a20");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(60,224,192,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, w - 48, h - 48);

  ctx.fillStyle = "#3ce0c0";
  ctx.font = "600 26px ui-monospace, monospace";
  ctx.fillText("LiqRadar", 64, 92);
  ctx.fillStyle = "#6d7d92";
  ctx.font = "16px ui-monospace, monospace";
  ctx.fillText("Solana perp liquidation risk · liqradar.netlify.app", 64, 120);

  ctx.fillStyle = "#e9eef6";
  ctx.font = "600 44px -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`${data.asset} · ${data.leverage}× ${data.side}`, 64, 196);
  ctx.fillStyle = "#a8b6c8";
  ctx.font = "20px ui-monospace, monospace";
  ctx.fillText(`entry ${data.entryLabel} · collateral ${data.collateralLabel} · ${data.venueName}`, 64, 230);

  ctx.fillStyle = "#3ce0c0";
  ctx.font = "700 150px ui-monospace, monospace";
  ctx.fillText(`${data.probPct}%`, 60, 390);

  ctx.fillStyle = "#e9eef6";
  ctx.font = "22px -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`chance it moved ${data.distancePct}% against you within ${data.horizon} days`, 66, 432);
  ctx.fillStyle = "#6d7d92";
  ctx.font = "16px -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`past-year frequency in ${data.windows} windows · not a forecast`, 66, 462);

  ctx.fillStyle = "#a8b6c8";
  ctx.font = "20px ui-monospace, monospace";
  ctx.fillText(`Liquidation ${data.liqLabel}`, 64, 530);
  ctx.fillStyle = "#6d7d92";
  ctx.font = "15px ui-monospace, monospace";
  ctx.fillText(`${data.footnote}`, 64, 566);

  ctx.fillStyle = "#3ce0c0";
  ctx.beginPath();
  ctx.arc(w - 90, 90, 26, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(60,224,192,0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w - 90, 90);
  ctx.lineTo(w - 70, 70);
  ctx.stroke();
  ctx.fillStyle = "#3ce0c0";
  ctx.beginPath();
  ctx.arc(w - 90, 90, 5, 0, Math.PI * 2);
  ctx.fill();
}
