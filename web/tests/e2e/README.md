# Headless checks

The checks behind docs/MEJORA-RADICAL.md, run against a real server with live SIRI data in a
phone-sized Chromium. They are not part of `npm test`: they need a running server, a browser and
buses on the street (at night some checks have nothing to look at).

```bash
npm run build && PORT=3000 NUXT_DATA_DIR=./data node .output/server/index.mjs   # terminal 1
npm i --no-save playwright-core && npx playwright-core install --only-shell chromium   # once
node tests/e2e/p2-camera.mjs                                                    # terminal 2
```

| Script | What it checks |
|---|---|
| `p1-stale.mjs` | Coming back to the page (visibility, pageshow/bfcache, focus) asks again; old arrivals are aged or dropped, never shown as live |
| `p1-vehicles.mjs` | Same for bus positions |
| `p2-camera.mjs` | Framing a stop, a line, nearby stops and the user, on phone and desktop, after rotating, opening a panel, coming back, and from a 0-size container; stops drawn above buses and picked first |
| `p3-home.mjs` | Home: the map on top, the closest stops under it with minutes and time, favourites after; search still one tap away |
| `p4-pages.mjs` | Home, `/map`, stop and line pages share one live map with stops and buses |
| `p7-checks.mjs` | Street-closure note, notification bell across polls, console, service-worker caching |
| `p8-seo.mjs` | Crawlable links, titles, share pictures, real 404s, `noindex` pages |
| `p10-vehicle.mjs` | A chosen bus: the map follows it while it moves, number, destination and heading, details in a small card over the full map; choosing the base map. `ONLY=desktop,desktopStop,phone,styles` runs some parts |
| `p11-filter-search.mjs` | The map's filter (every line drawn at first, kinds, one stop, line, closure or bus; other pages stay whole), the search (pages, closures, numbers) and `/closures` |
| `p12-transitions.mjs` | Page changes (the chosen name travels to the title, also from a scrolled list, and back), pages of the other layout, a bus's card to its line, the line from a stop's title to the map (large screens only), the link to the latest changes, the re-centre button, the folded map credits, the home link to `/closures`. Name parts to run only some: `names,namesWide,map,mapWide,layouts,bus,busWide,rest` |
| `p13-my-bus.mjs` | "See where the bus is" from a stop, the home screen and the alerts: bus and stop framed together clear of the card, as it comes closer, after moving the map by hand, on closing, and when nobody knows where the bus is. Parts: `phone,small,desktop,home,alerts,missing` |
| `p14-no-webgl.mjs` | Without WebGL the plain map takes over (tiles, stops, taps, zoom); with it, it is never downloaded; the loader shows and goes. `ONLY=gl` or `ONLY=nogl` runs one half |
| `p15-estimated.mjs` | A bus placed by its times has its own icon, arrow and note on its card, with and without WebGL. `ONLY=gl` or `ONLY=nogl` runs one half |
| `p16-line-buses.mjs` | A line's banner and its page of buses: each one in its place between stops, only that line's on the map with no stop standing out, opening one and coming back, the estimate note, no buses, Arabic, without WebGL, and `/mcp`. `ONLY=phone,desktop,nogl,arabic` runs some parts |
| `p17-stop-buses.mjs` | A stop's page: the buses on their way there stand out on its map, the rest fade (other way, already gone, other lines) and still open; with and without WebGL. `ONLY=gl,nogl` runs one |
| `p9-umami.mjs` | Page views, clicks, element views and time on page are sent to Umami |

`BASE` (default `http://localhost:3000`), `CHROMIUM_PATH` (any Chromium; default the one Playwright
installed) and `OUT` (screenshots, default `./e2e-shots`) change the defaults. The scripts read the
map through `window.__busMap`.
