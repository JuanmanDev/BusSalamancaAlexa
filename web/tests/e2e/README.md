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
| `p3-home.mjs` | Home: favourites, then nearby stops with their arrivals at the top; search still one tap away |
| `p4-pages.mjs` | Home, `/map`, stop and line pages share one live map with stops and buses |
| `p7-checks.mjs` | Street-closure note, notification bell across polls, console, service-worker caching |

`BASE` (default `http://localhost:3000`), `CHROMIUM_PATH` (any Chromium; default the one Playwright
installed) and `OUT` (screenshots, default `./e2e-shots`) change the defaults. The scripts read the
map through `window.__busMap`.
