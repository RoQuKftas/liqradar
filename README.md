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
| **P(liquidation within N days)** | The share of completed N-day windows in the last 365 daily candles in which price moved at least that far against your side |
| **Venue comparison** | The same position priced on six Solana perp venues, each with its own maintenance margin and fees |
| **Evidence** | A histogram of every past window, the worst case, and a Gaussian benchmark to show what the simple model misses |
| **Share card** | A PNG of the verdict, drawn on a canvas |

No account, no wallet, no server, no build step. It works offline after the first load.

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

**Optional — Coingecko.** Open *Data settings* in the position panel and paste a Coingecko API key. It
stays in that browser's `localStorage`, is sent only to `api.coingecko.com`, and turns on a second,
independent frequency test computed from Coingecko's own 365-day close series. Without a key the app
uses the bundled candles and keyless price APIs, and every number still works.

```bash
# .env.example — copy to .env if you prefer to keep the key in a file for your own tooling
COINGECKO_API_KEY=          # optional, demo key (CG-...) or Analyst key; the app also accepts it in the UI
```

No secret is ever bundled into the site: a key committed to a public repo is a rejected submission and a
leaked key, so the app reads it from the visitor's browser instead.

## Test it

```bash
python3 tests/run_tests.py            # 134 engine assertions, PASS/FAIL summary
python3 tests/run_tests.py --write-cases   # regenerate tests/cases.json from the suite
python3 scripts/check_js.py           # run js/math.js under QuickJS against the same cases
```

Then open `tests/index.html` on the deployed site (or locally) — it imports the production `js/math.js`
and re-runs all 66 conformance cases plus 8 invariants in your browser.

## How Coingecko API is used

Coingecko is the product's optional independent data path, not decoration:

| Call | Where | What it drives |
|---|---|---|
| `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily` | `js/data.js → coingeckoCloses()` | 365 daily closes, cached 12 h, used to re-run the frequency test on closing prices only (`empiricalFromCloses`) and shown next to the bundled wick-based number |
| `GET /simple/price?ids=…&vs_currency=usd&include_24hr_change=true` | `js/data.js → coingeckoPrices()` | Live price per asset and 24 h change (used as a price source and a freshness check) |

The app degrades honestly: if the key is missing or the call fails, the Coingecko row reads `add key` or
`error` and the rest of the page keeps working on the bundled dataset and the keyless price APIs. Which
mode is active is printed in the header pill and in the sources panel.

## How Solana is used

1. **The six venues are Solana programs**: Velocity (formerly Drift), Flash Trade, Jupiter Perps, Phoenix,
   GMX V2 on Solana (formerly GMTrade) and Pacifica. Their maintenance margin, fees and liquidation rules
   are the inputs to every liquidation price on the page.
2. **Live parameters are read from the venues' own Solana endpoints on load**: Phoenix
   (`perp-api.phoenix.trade/v1/view/exchange/markets`) and Pacifica (`api.pacifica.fi/api/v1/info`) publish
   per-market leverage, risk factors and fees; those rows display a `live` badge with the read time. When a
   call fails the bundled snapshot in `js/data/venues.json` is used and the badge says so.
3. **Prices come from Jupiter Price API v3** for the Solana mints (SOL, JUP, WIF, BONK), with OKX and
   Coinbase as fallbacks for the whole asset list.
4. **The dataset is Solana-native where it matters**: the assets are the ones Solana perps actually list,
   and the venue matrix marks where an asset is not listed rather than inventing a row.

## Where the numbers come from

| Layer | Source | File |
|---|---|---|
| 365 daily OHLCV per asset | OKX v5 `/market/candles` (no key) | `js/data/candles.json`, built by `scripts/fetch_candles.py` |
| Maintenance margin, fees, liquidation rules | Each venue's own documentation, quoted verbatim with the URL | `js/data/venues.json` |
| Live per-market parameters | Phoenix and Pacifica public APIs | read at page load, 5-minute cache |
| Prices | Jupiter v3 → OKX → Coinbase | `js/data.js` |
| Optional cross-check | Coingecko OHLC/close series | `js/data.js` |

A figure the venue does not publish is **never guessed**. It is marked `unverified`, and the cell says
which documented example value was used instead. GMX's per-market liquidation threshold is documented
only as a 0.25–1% range, so LiqRadar uses 1% and labels the row `range` — the worst case, not the
flattering one.

## Layout

```
index.html              the app
css/style.css           one stylesheet, no framework
js/math.js              liquidation price, empirical frequency, GBM, volatility — pure functions
js/data.js              candles, live venue parameters, prices, Coingecko
js/chart.js             canvas histogram and share card
js/app.js               state, rendering, URL sync
js/data/candles.json    365 daily candles × 6 assets (OKX)
js/data/venues.json     six venues with citations, caveats and verification status
tests/index.html        in-browser test runner (imports js/math.js)
tests/cases.json        66 conformance cases shared by Python and the browser
tests/run_tests.py      Python suite: 134 assertions incl. bisection and brute-force oracles
tests/engine.py         Python reference implementation
scripts/fetch_candles.py  regenerate the bundled dataset
scripts/check_js.py     run js/math.js under QuickJS against tests/cases.json
sw.js, manifest.webmanifest, assets/icon.svg   offline shell (PWA)
EVALUATION.md           verification results, deviations and limits
CREDITS.md              data attribution and licences
```

## Limits, stated on the page itself

- P(hit) is a **frequency in the past year**, not a forecast. One year is one sample.
- Funding and borrow fees are shown but not compounded into the liquidation price; the venue's partial
  liquidation sizing, oracle confidence bands and cross-margin collateral haircuts are described, not
  modelled.
- The liquidation price assumes a stable quote-currency collateral. On a cross-margin venue where the
  collateral is the traded asset, the real level is closer: Velocity's own worked example liquidates a
  10× SOL long at \$83.68 instead of \$77.32 for exactly that reason.

MIT licensed. Not investment advice.
