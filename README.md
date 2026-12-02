# LiqRadar

**Before you open a Solana perpetual: how far is your liquidation, and how often has the market
actually moved that far inside a week?**

Live app: **https://liqradar-app.netlify.app** · Engine tests: **/tests/index.html**

LiqRadar is a static web app. Give it an asset, a side, a leverage, an entry price and collateral, and it
returns:

| Output | What it is |
|---|---|
| **Liquidation price** | Solved from the venue's maintenance margin and fees, so `equity(P) = requirement(P)` exactly |
| **Distance to liquidation** | The move against you, as a percentage of entry |
| **P(liquidation within N days)** | The share of completed N-day windows in the past year in which price moved at least that far against your side — computed on **Coingecko's 365 daily prices** (one price per day, 00:00 UTC), with an **intraday stress test** on OKX's daily highs and lows printed beside it |
| **Venue comparison** | The same position priced on six Solana perp venues, each with its own maintenance margin and fees |
| **Evidence** | A histogram of every past window, the worst case, and a Gaussian benchmark for comparison |
| **Share card** | A PNG of the verdict, drawn on a canvas |

No account, no wallet, no server, no build step, and no API key: the Coingecko series ships with the
site and is refreshed from Coingecko's public API when the page loads. It works offline after the first load.

| | |
|---|---|
| ![The verdict card and position inputs](docs/app-home.png) | ![Six venues side by side](docs/app-venues.png) |
| The verdict: liquidation price, distance, past-year frequency | The same trade on six venues, each with its own margin and fees |
| ![The evidence panel](docs/app-evidence.png) | ![A saved share card](docs/share-card.png) |
| Every past window, with your distance as the line | The share card the browser draws and saves |

---

## Run it

```bash
git clone https://github.com/RoQuKftas/liqradar.git
cd liqradar
python3 -m http.server 8080
# open http://localhost:8080
```

Any static file server works; there is nothing to install or compile. The app is plain HTML, CSS and
ES modules.

**Optional — Coingecko key.** Open *Data settings* in the position panel and paste a Coingecko API key
(a demo `CG-…` key or a paid Analyst/Lite key). It stays in that browser's `localStorage` and is sent only
to Coingecko. The key is not needed to use the app: without one it fetches the same series from Coingecko's
public endpoint, and the bundled copy answers whenever the network does not.

```bash
# .env.example — copy to .env if you prefer to keep the key in a file for the dataset script
COINGECKO_API_KEY=          # optional; scripts/fetch_coingecko.py reads it, the site never does
```

No secret is ever bundled into the site: a key committed to a public repo is a rejected submission and a
leaked key, so the app reads it from the visitor's browser instead.

## Test it

```bash
python3 tests/run_tests.py            # 142 engine assertions, PASS/FAIL summary
python3 tests/run_tests.py --write-cases   # regenerate tests/cases.json from the suite
python3 scripts/check_js.py           # run js/math.js under QuickJS against the same cases
```

Then open `tests/index.html` on the deployed site (or locally) — it imports the production `js/math.js`
and re-runs all 70 conformance cases plus 8 invariants in your browser.

## How Coingecko API is used

Coingecko is the primary data path, not decoration. The number in the verdict is computed from Coingecko's
365 daily prices, and the live spot price is Coingecko's.

| Call | Where | What it drives |
|---|---|---|
| `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily` | `js/data.js → coingeckoCloses()`; bundled copy in `js/data/coingecko.json`, written by `scripts/fetch_coingecko.py` | The 365 daily prices the frequency test runs on — one price per day at 00:00 UTC. Each price becomes a daily candle (`Math.candlesFromCloses`), so P(hit) is a day-to-day count on Coingecko data. `tests/run_tests.py` proves that path reproduces the close-only frequency exactly |
| `GET /simple/price?ids=…&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true` | `js/data.js → coingeckoPrice()` | The live spot price, the 24 h change printed under the inputs, and the “Use live price” entry |

The series is daily: Coingecko returns one price per day at 00:00 UTC, not an intraday close.
The app degrades honestly in both directions. On load it asks Coingecko for a fresh 365-day series; if
that call is rate-limited or offline, the bundled Coingecko series — fetched 2026-12-02, shipped in the
repository — answers instead, and the sources panel says which one was used. If the asset has no Coingecko
series at all, the page says it fell back to OKX and labels the numbers that way. Price has four sources in
order: Coingecko, Jupiter, OKX, Coinbase.

Key handling: no key uses the public endpoint; a `CG-…` key is sent as `x-cg-demo-api-key`; any other key
is treated as a paid Analyst/Lite key and sent as `x-cg-pro-api-key` to `pro-api.coingecko.com`. A key only
raises the rate limit — it is never required, and never committed.

**Attribution.** Wherever the data is shown, the page credits it: “Data provided by
[Coingecko](https://www.coingecko.com?utm_source=liqradar&utm_medium=referral)” sits under the headline
number, in the sources panel beside the endpoint and fetch time, and in the footer, following the
[Coingecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana is used

1. **The six venues are Solana programs**: Velocity (formerly Drift), Flash Trade, Jupiter Perps, Phoenix,
   GMX V2 on Solana (formerly GMTrade) and Pacifica. Their maintenance margin, fees and liquidation rules
   are the inputs to every liquidation price on the page.
2. **Live parameters are read from the venues' own Solana endpoints on load**: Phoenix
   (`perp-api.phoenix.trade/v1/view/exchange/markets`) and Pacifica (`api.pacifica.fi/api/v1/info`) publish
   per-market leverage, risk factors and fees; those rows display a `live` badge with the read time. When a
   call fails the bundled snapshot in `js/data/venues.json` is used and the badge says so.
3. **Prices come from Jupiter Price API v3** for the Solana mints (SOL, JUP, WIF, BONK), after Coingecko's
   `simple/price`, which is the first source for every asset; OKX and Coinbase are the last fallbacks.
4. **The dataset is Solana-native where it matters**: the assets are the ones Solana perps actually list,
   and the venue matrix marks where an asset is not listed rather than inventing a row.

## Where the numbers come from

| Layer | Source | File |
|---|---|---|
| 365 daily prices per asset, 00:00 UTC (the headline series) | **Coingecko API** `/coins/{id}/market_chart`, keyless, also refreshed live in the browser | `js/data/coingecko.json`, built by `scripts/fetch_coingecko.py` |
| 365 daily OHLC per asset (the intraday stress test) | OKX v5 `/market/candles` (no key) | `js/data/candles.json`, built by `scripts/fetch_candles.py` |
| Maintenance margin, fees, liquidation rules | Each venue's own documentation, quoted verbatim with the URL | `js/data/venues.json` |
| Live per-market parameters | Phoenix and Pacifica public APIs | read at page load, 5-minute cache |
| Prices | **Coingecko** `simple/price` → Jupiter v3 → OKX → Coinbase | `js/data.js` |

A figure the venue does not publish is **never guessed**. It is marked `unverified`, and the cell says
which documented example value was used instead. GMX's per-market liquidation threshold is documented
only as a 0.25–1% range, so LiqRadar uses 1% and labels the row `range` — the worst case, not the
flattering one.

## What was built during the hackathon (1–15 December 2026)

Everything in this repository was written inside the Long Tail build window: the first commit is
2026-12-02 21:50 KST, the second 2026-12-03. The Coingecko-first build added on 3 December:

- `scripts/fetch_coingecko.py` and `js/data/coingecko.json` — six assets × 365 Coingecko daily prices,
  with the endpoint, fetch time and attribution stored next to the data.
- `js/data.js` — Coingecko as the primary series and price source, live refresh with a 12 h cache,
  demo/paid key routing, and honest fallbacks (OKX → Jupiter → Coinbase).
- `js/math.js → candlesFromCloses()` — turns a close series into candles so the frequency engine runs on
  Coingecko data, with tests that prove the transform reproduces the close-only frequency exactly.
- The verdict, evidence panel and venue table rebuilt around the Coingecko series, with the OKX intraday
  wick count as a second, stricter number in the model table and in the verdict sentence.
- Coingecko attribution under the headline, in the sources panel and in the footer.

## Layout

```
index.html              the app
css/style.css           one stylesheet, no framework
js/math.js              liquidation price, empirical frequency, GBM, volatility — pure functions
js/data.js              Coingecko series and price, live venue parameters, OKX candles
js/chart.js             canvas histogram and share card
js/app.js               state, rendering, URL sync
js/data/coingecko.json  365 daily prices × 6 assets (Coingecko) — the headline series
js/data/candles.json    365 daily OHLC × 6 assets (OKX) — the stress test
js/data/venues.json     six venues with citations, caveats and verification status
tests/index.html        in-browser test runner (imports js/math.js)
tests/cases.json        70 conformance cases shared by Python and the browser
tests/run_tests.py      Python suite: 142 assertions incl. bisection and brute-force oracles
tests/engine.py         Python reference implementation
scripts/fetch_coingecko.py  regenerate the Coingecko close series
scripts/fetch_candles.py    regenerate the OKX intraday candles
scripts/check_js.py     run js/math.js under QuickJS against tests/cases.json
sw.js, manifest.webmanifest, assets/icon.svg   offline shell (PWA)
EVALUATION.md           verification results, deviations and limits
CREDITS.md              data attribution and licences
```

## Limits, stated on the page itself

- P(hit) is a **frequency in the past year**, not a forecast. One year is one sample.
- The headline number counts **daily prices** (one per day at 00:00 UTC), which is what Coingecko's
  market_chart serves for a full year. Intraday wicks liquidate positions that later close back above the
  line, so the page also runs the same test on OKX's daily highs and lows and prints that number beside the
  headline — never lower, and 10 to 16 points higher on the six assets carried here.
- Funding and borrow fees are shown but not compounded into the liquidation price; the venue's partial
  liquidation sizing, oracle confidence bands and cross-margin collateral haircuts are described, not
  modelled.
- The liquidation price assumes a stable quote-currency collateral. On a cross-margin venue where the
  collateral is the traded asset, the real level is closer: Velocity's own worked example liquidates a
  10× SOL long at \$83.68 instead of \$77.32 for exactly that reason.

MIT licensed. Not investment advice.
