# Credits and attribution

## Market data

- **Coingecko API — the primary series.** `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily`
  supplies the 365 daily prices (one per day, 00:00 UTC) the verdict is computed from; `GET /simple/price` supplies the spot price,
  the 24 h change and the 24 h volume. Those prices ship in `js/data/coingecko.json`, written by
  `scripts/fetch_coingecko.py`, and are refreshed in the browser from the public endpoint on load.
  **Data provided by [Coingecko](https://www.coingecko.com?utm_source=liqradar&utm_medium=referral).**
  Attribution is printed under the headline number, in the sources panel beside the endpoint and fetch
  time, and in the footer, per the
  [Coingecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).
  Coingecko is not affiliated with this project and does not endorse it.
- **OKX public market data** — `GET /api/v5/market/candles`, 365 daily candles with intraday highs and lows
  per asset, used for the stricter wick test and as the fallback series. Bundled in `js/data/candles.json`
  by `scripts/fetch_candles.py`. OKX is not affiliated with this project.
- **Jupiter Price API v3** — SOL/JUP/WIF/BONK spot prices on Solana, first fallback after Coingecko.
- **Coinbase Exchange** — last-resort fallback spot prices.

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
