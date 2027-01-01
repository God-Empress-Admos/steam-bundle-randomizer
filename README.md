# Steam Bundle Randomizer

Search the live Steam catalog, pick the games you like, and get random
bundles whose **total price** fits a range you choose. Prices are live and
shown in your selected region's currency.

Unofficial tool. Not affiliated with, endorsed by, or associated with Valve
Corporation. Steam is a trademark of Valve Corporation.

## Features

- Live search across the Steam catalog, with prices per region
- 60 regions and 36 currencies; pick one and everything follows
- Bundle rules: minimum and maximum total, optional target total, optional
  minimum and maximum game count
- Random bundle generation with clear warnings when your settings conflict
- Your game list is stored in your browser only, and can be exported to JSON
  and imported back or shared
- Refresh prices for your list at any time

## How it works

- **Frontend:** plain HTML, CSS and JavaScript, no build step, hosted on
  GitHub Pages. Your game list lives in your browser's localStorage.
- **Proxy:** two small [GitHub Pages
  Functions](https://github.com/features/pages) in `functions/api/` forward
  requests to Steam and add the CORS headers browsers need:
  - `/api/search`: Steam store search with prices in the requested region
  - `/api/prices`: current prices for up to 20 app IDs
- Both responses are briefly cached to be gentle on Steam.

## Limits

- Search shows up to 50 results per query; refine your term to find specific
  titles. Results without a price are hidden automatically.
- Games without a purchasable price are shown as "Not purchasable" and
  excluded from bundles.
- Prices can change at any time; use **Refresh prices** or reload the page.

## License

Released under the GNU GPL v3.0. See [LICENSE](LICENSE).