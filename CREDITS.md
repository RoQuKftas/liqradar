# Credits and attribution

## Market data

- **Daily OHLCV** — OKX public market data (`/api/v5/market/candles`), 365 days per asset, fetched
  by `scripts/fetch_candles.py`. Bundled in `js/data/candles.json` so the app works offline and without
  a key. OKX is not affiliated with this project.
- **Coingecko** — optional live prices and a 365-day close series
  (`/api/v3/simple/price`, `/api/v3/coins/{id}/market_chart`). When Coingecko data is displayed it is
  attributed in the sources panel and the page footer, per the
  [Coingecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).
  Data provided by Coingecko; Coingecko is not affiliated with this project.
- **Jupiter Price API v3** — SOL/JUP/WIF/BONK spot prices on Solana.
- **Coinbase Exchange** — fallback spot prices.

## Venue parameters

Every maintenance margin, fee and liquidation rule is quoted from the venue's own documentation, with the
URL and the quote stored next to the value in `js/data/venues.json` and printed on the page:

- Velocity (formerly Drift) — https://docs.velocity.exchange
- Flash Trade — https://docs.flash.trade
- Jupiter Perps — https://docs.jup.ag/user-docs/trade/perps
- Phoenix — https://docs.phoenix.trade
- GMX V2 — https://docs.gmx.io
- Pacifica — https://docs.pacifica.fi

Live per-market parameters are read from the public endpoints
`https://perp-api.phoenix.trade/v1/view/exchange/markets` and `https://api.pacifica.fi/api/v1/info`.

## Method references

- Abramowitz & Stegun, *Handbook of Mathematical Functions*, eq. 26.2.17 — the normal CDF approximation
  used for the Gaussian benchmark.
- The reflection principle for the probability that a driftless Brownian motion touches a barrier:
  `P = 2·Φ(−d / σ√T)`.

## Software

No frameworks, no bundler, no runtime dependencies. Charts are drawn with the Canvas 2D API; the only
build-time tooling is Python 3 for the dataset script and the test suite, and QuickJS (optional) to run
the JavaScript engine outside a browser.
