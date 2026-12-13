# Token Radar v4 — pre-token protocols priced on an empirical size curve

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Steveales-1122/token-radar-01-v4/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Steveales-1122/token-radar-01-v4/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the [token-radar-01](https://make.fun/bounty/token-radar-01) bounty on make.fun: a dashboard that finds protocols that record no token, ranks them by an implied launch value, and shows how to farm each one.

## What changed from v3

v3 priced a protocol as TVL × its category's median mcap/TVL multiple × momentum × maturity × risk. That prices a $10M protocol and a $10B protocol at the same multiple, but the market does not: across the snapshot's 128 priced protocols, market cap grows with roughly the square root of TVL. v4 fits that relationship directly:

```
log(mcap) = a + b × log(TVL)        (OLS, fitted at runtime; a = 6.964567, b = 0.522266 on this snapshot)
implied   = exp(a + b × log(TVL) + category adjustment)
```

The category adjustment is the category's median log-residual from the curve, shrunk by n/(n+10) so a category with few priced peers cannot swing a price. Momentum, maturity and risk multipliers were tested and dropped: they moved the median error slightly but cost within-2× accuracy and rank correlation.

Every coefficient is fitted at runtime from the snapshot the program is handed — nothing is hard-coded — and the dashboard recomputes a leave-one-out audit of both models on the spot.

## Measured edge (leave-one-out over the 128 priced protocols)

| model | median \|log err\| | within 2× | Spearman |
|---|---|---|---|
| v3 (category multiple × momentum × maturity × risk) | 1.690 | 20.3% | 0.389 |
| **v4 (size curve + shrunk category adjustment)** | **1.291** | **32.8%** | **0.405** |

5-fold cross-validation agrees (v4 1.264 / 32.0% / 0.430 vs v3 1.466 / 25.8% / 0.412). Each row's low/high band is the v4 model's own leave-one-out residual interquartile range (×0.29 to ×4.13 of the implied value) — the model's measured uncertainty, stated as such.

## Board

**198 rows**: the full 40-protocol house watchlist plus every pre-token protocol below the $50M floor that passes the snapshot's own launch-candidate rule (no wrapped, staked or bridged products of a token that already trades, no versioned copies, no centralised exchanges). Ranked by implied value, each row with 7 concrete farm steps. Protocols that already record a token are shown separately, at the market's own values, never mixed into the ranked board.

## Dashboard

- Model-audit panel: the fitted curve and the leave-one-out table, recomputed at runtime
- Sortable, filterable board (search, category, watchlist-only, four sort orders)
- Detail view per protocol: curve price, category adjustment, value band, the calculation line by line, and the farm plan
- Live-token strip for scale
- Static page, no network, no framework: `dashboard/index.html` + `app.css` + `app.js` reading `data.js`

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Requires Node.js 22.18 or later. The program reads the snapshot, fits the curve, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory, and checks the board against the gate's shape before writing anything.

## Layout

- `main.ts` — entry program: read snapshot, fit model, write outputs, build dossier
- `lib/model.ts` — size-curve fit, leave-one-out audit, eligibility, farm plans, gate checks
- `dashboard/` — the static page (index.html, app.css, app.js)
- `screenshots/` — board, detail and filtered views of the dashboard
- `vendor/makefun-board.ts` — make.fun dossier library (vendored)
