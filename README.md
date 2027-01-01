# Steam Bundle Randomizer

Live: https://steam-bundle-randomizer.god-empress-admos.workers.dev/

Search the live Steam catalog, pick games, and get random bundles whose
total price fits a range you choose. Prices are live, in your selected
region's currency.

Unofficial tool. Not affiliated with, endorsed by, or associated with
Valve Corporation. Steam is a trademark of Valve Corporation.

## Features

- Live search with per-region prices: 60 regions, 36 currencies
- Bundles by total-price range, optional target total, optional game
  count range
- Clear warnings when your settings conflict
- List stored in your browser only; export and import as JSON

## How it works

Plain HTML, CSS and JavaScript, no build step; the list lives in browser
localStorage. A Worker (`worker.js`) forwards `/api/search` and
`/api/prices` to Steam, returns JSON, caches briefly, and serves the
static files, so one deployment hosts the site.

## Limits

- Search returns up to 50 results per query; unpriced results are hidden
- Games without a purchasable price show as "Not purchasable" and are
  excluded from bundles
- Prices change; use Refresh prices or reload the page

## License

GPL v3.0. See [LICENSE](LICENSE).
