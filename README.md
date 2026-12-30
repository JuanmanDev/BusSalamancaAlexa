# Bus Salamanca — Alexa Skill + Web App

<br>

## 💖 Support this project
If you found this project helpful, please consider supporting it!

[![GitHub Sponsor](https://img.shields.io/badge/Sponsor-JuanmanDev-ea4aaa?style=for-the-badge&logo=github)](https://github.com/sponsors/JuanmanDev) [![Ko-fi](https://img.shields.io/badge/Ko--fi-F16061?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/juanmandev) [![PayPal](https://img.shields.io/badge/PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://paypal.me/juanmandev)

<br>

[![Docker Build and Push](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/docker-publish.yml)
[![Web Docker Build](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/web-docker-publish.yml/badge.svg)](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/web-docker-publish.yml)
[![Release](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/release.yml/badge.svg)](https://github.com/JuanmanDev/BusSalamancaAlexa/actions/workflows/release.yml)

Real-time bus arrival times for **Salamanca (Spain)**, available as:

| | |
|---|---|
| 🗣️ **Alexa skill** | [Bus Salamanca on amazon.es](https://www.amazon.es/dp/B0F59TDK93) — *"Alexa, abre Bus Salamanca"* |
| 🌐 **Web / PWA** | [bussalamanca.juanman.tech](https://bussalamanca.juanman.tech/) — live map, vehicles, routes, notifications, 13 languages |

Both use the public real-time data of *Salamanca de Transportes*.

## 📷 Screenshots

### On the phone

| Home: the closest stops | A stop, live | A bus, followed |
|:---:|:---:|:---:|
| <img src="docs/screenshots/mobile-home.webp" alt="Phone: map on top and the closest stops with their next buses" width="250"> | <img src="docs/screenshots/mobile-stop.webp" alt="Phone: next arrivals of a stop under its map" width="250"> | <img src="docs/screenshots/mobile-bus.webp" alt="Phone: the map follows bus 160 of line 9 towards Zurguén" width="250"> |
| **A line and its stops** | **Trip planner** | **Dark mode** |
| <img src="docs/screenshots/mobile-line.webp" alt="Phone: line 9 on the map and its list of stops" width="250"> | <img src="docs/screenshots/mobile-route.webp" alt="Phone: a trip with line 8, step by step" width="250"> | <img src="docs/screenshots/mobile-stop-dark.webp" alt="Phone: a stop in dark mode" width="250"> |

### On the desktop

Lists and arrivals beside the live map; a chosen bus opens a small card over the full map.

<img src="docs/screenshots/desktop-stop.webp" alt="Desktop: buses on the map, arrivals of a stop on the right" width="820">

| Home | Following a bus | A line, in dark mode |
|:---:|:---:|:---:|
| <img src="docs/screenshots/desktop-home.webp" alt="Desktop: closest stops beside the map" width="270"> | <img src="docs/screenshots/desktop-map.webp" alt="Desktop: the full map follows the chosen bus along its route" width="270"> | <img src="docs/screenshots/desktop-line-dark.webp" alt="Desktop: line 9 in dark mode" width="270"> |

Real data, simulated position. To renew them, see [`web/scripts/readme-shots.mjs`](web/scripts/readme-shots.mjs).

## 🗣️ What Alexa says

Short answers, in Spanish, English, French, German, Italian and Portuguese:

> **"Alexa, abre Bus Salamanca"** (with a saved stop)<br>
> En Calle Gran Vía 25, línea 9 llega en 2 minutos, línea 14 en 10 minutos y línea 9 en 23 minutos.
>
> **"¿Cuándo llega el 9?"**<br>
> En Calle Gran Vía 25, línea 9 llega en 2 minutos. Ya está cerca, a 400 metros. El siguiente llega en 23 minutos.
>
> **"Consulta la parada 60"** (more buses than fit in one breath)<br>
> Parada 60, Plaza España. Línea 9 llega en 2 minutos, […]. También vienen las líneas 7 y 11. ¿Te digo alguna?

It also saves your stops, finds the ones near you or on a street, and on an Echo Show it draws
the live map and has a home-screen widget.

## 🤖 Alexa+ compatibility

Alexa+ answers a bus question by calling the MCP server (`POST /mcp`), not by opening the
classic skill. That server describes each tool for spoken Spanish, returns a sentence Alexa
can say, and accepts stop numbers as digits or as words. The classic skill still handles
"abre Bus Salamanca", including the slots and built-in intents Alexa+ sends. See
**[ALEXA_PLUS.md](ALEXA_PLUS.md)** for both paths and for the add-on registration, which
needs an allowlisted Amazon developer account.

## 🧱 Repository layout

```
src/                 Alexa skill backend (TypeScript, ask-sdk, Express, SQLite)
  handlers/          Intent handlers (incl. CanFulfillIntentRequest, Fallback, Repeat…)
  services/          WebApiClient (the web app's arrivals), BusService (SIRI SOAP, fallback), StorageService (SQLite)
  utils/             APL documents, StopNumberParser (digits + Spanish/English words)
skill-package/       Alexa manifest (skill.json) + interaction models (one per language)
openapi.yaml         REST API for Alexa+ Action SDK / agents (/api/action/…)
web/                 Nuxt 4 web app + PWA (Nuxt UI, MapLibre, Pinia, i18n, Umami)
siri/                SIRI experiments / test scripts
```

## 🏗️ Architecture

```
┌──────────────┐   ┌──────────────┐   ┌────────────────────────────┐
│ Alexa device │──▶│ Alexa Cloud  │──▶│ Docker: Express + ask-sdk  │
│ / Alexa+     │◀──│ (LLM router) │◀──│ SQLite (saved stops), MCP  │
└──────────────┘   └──────────────┘   │ REST /api/action (OpenAPI) │
                                      └──────────────┬─────────────┘
                                                     ▼ arrivals, map
┌──────────────┐   ┌───────────────────────────────────────────────┐   ┌────────────────────────┐
│ Browser/PWA  │──▶│ Docker: Nuxt 4 (SSR + Nitro API)              │──▶│ Salamanca de Tr.       │
└──────────────┘   │ arrival model, street router, share pictures  │   │ JSON API, SIRI SOAP    │
                   └───────────────────────────────────────────────┘   └────────────────────────┘
```

If the web app cannot be reached, the skill asks SIRI directly and says those minutes as approximate.

## 🚀 Skill backend (Docker)

```yaml
services:
  bus-salamanca:
    image: ghcr.io/juanmandev/bussalamancaalexa:latest
    ports:
      - "3000:3000"
    environment:
      - VERIFY_SIGNATURE=true
      - ALEXA_SKILL_ID=amzn1.ask.skill.xxxx   # optional but recommended
    volumes:
      - ./data:/data
```

Endpoints: `POST /` (Alexa), `POST /mcp` (MCP), `GET /health`, `GET /openapi.yaml`,
`GET /api/action/stop/:n`, `GET|POST /api/action/user/:userId/stop`.
Details in [DEPLOY.md](DEPLOY.md).

## 🔌 MCP server

The same bus data is exposed over the [Model Context Protocol](https://modelcontextprotocol.io).
Alexa+ uses this endpoint as its add-on. Claude, an editor or any other MCP host can use it
too. Streamable HTTP, protocol 2025-11-25, stateless, no authentication — the data is public.

```
https://mcp.bussalamanca.juanman.tech/mcp
```

| Tool | What it does |
|---|---|
| `get_stop_arrivals` | Real-time arrivals for a stop: line, destination, minutes away |
| `search_stops` | Find stops by street or name (accent- and case-insensitive), or by number |
| `nearby_stops` | Up to three stops within 700 m of a latitude and longitude |
| `list_lines` | Every urban line with its route and directions |
| `get_line_stops` | The ordered stops of a line, per direction |

Add it to Claude Code with:

```bash
claude mcp add --transport http bus-salamanca https://mcp.bussalamanca.juanman.tech/mcp
```

The site explains how to connect it, in 13 languages: <https://bussalamanca.juanman.tech/mcp>.

Tools read through the web app's arrivals route, so they share the same coalesced SIRI call per
stop as the website and the Echo Show widget. Source in [`src/mcp/server.ts`](src/mcp/server.ts).

### Local development

```bash
npm install
VERIFY_SIGNATURE=false npm run dev   # tsx watch, port 3000
npm test                              # unit and in-process skill tests, no network
npm run test:local                    # 13 smoke requests (Launch, intents, CanFulfill, …)
npm run build                         # tsc → dist/
```

Environment variables: see [`.env.example`](.env.example).

## 🌐 Web app

```bash
cd web
npm install
npm run dev          # http://localhost:3000
npm run build        # .output/ (Node server)
```

Features:

- Live map (MapLibre + OpenFreeMap) with every bus, its heading and its line drawn along the streets it uses.
  Choose a bus and the map follows it, or tap the map button beside an arrival to see that bus and
  your stop together. Seven map styles to pick from in settings.
- Roadworks and closed streets (city open data) on the map, on a page of their own and on each stop and line they affect.
- One filter on the map for what to show: kinds, or single lines, stops, buses and closures. The search also finds pages and closures.
- Pages change with the browser's view transitions: the stop or line you choose travels to the title of its page. A stop's title is joined to its place on the map by a fine line for a few seconds (large screens only), and a button takes the map back to what you chose once you have moved it.
- Arrivals corrected with observed history. A bus the official feed is wrong about is marked as unconfirmed.
- Every line has a page of its buses: each direction as a strip, the stops as far apart as the bus takes between them, and the buses in their place. Tap one to follow it on the map.
- Between two GPS readings, and when they stop coming, a bus is moved on by the time its line has been measured to take from stop to stop.
- At the end of a line, a bus that finished its trip is not listed as arriving, and the next one is given at the time it leaves.
- Closest stops on the home page, favourites, and search by stop, line or street.
- Trip planner that lists every line serving each ride, and arrival notifications.
- Offline PWA, dark mode, 13 locales, Umami analytics, and [WebMCP](web/README.md#webmcp) tools for browser agents.

Built with Nuxt 4, Nuxt UI 4, Pinia, `@nuxtjs/i18n`, `@vite-pwa/nuxt`.

## 🔎 SEO

The web app ships: `<html lang/dir>` per locale, canonical + `hreflang` alternates (13 locales,
`x-default` → Spanish), Open Graph / Twitter cards, JSON-LD (`WebSite`,
`WebApplication`, `Person`, `BreadcrumbList` on stop and line pages, `BusStop` on stop pages,
`BusTrip` with its itinerary on line pages), `robots.txt` and multi-locale sitemaps
(`/sitemap_index.xml`, ~390 URLs per locale incl. every stop and line) generated by
`@nuxtjs/sitemap` from `server/api/__sitemap__/urls.get.ts`. Private pages (settings,
notifications, route results) are `noindex`.

`lastmod` on stop and line URLs is the date that entity's own content last changed — its name,
or the lines calling there — tracked by fingerprint in `server/utils/referenceData.ts`. It is
deliberately *not* the date of the request: a sitemap where every URL changed today is one
search engines learn to ignore, which is also why `autoLastmod` is left off.

Nothing is prerendered. These pages are driven by the live stop and line catalogue, and
prerendering baked whatever SIRI was serving at build time into static files — including
sitemaps that stayed frozen until the next deploy.

Lists are real links (`/stops` and `/lines` lead to every stop and line page), and a stop or line
that does not exist answers 404. Shared links show a picture of their own: `/og/home.jpg`,
`/og/stop/<id>.jpg` and `/og/line/<id>.jpg`, drawn by `web/server/utils/shareImage.ts`.
`web/tests/e2e/p8-seo.mjs` checks all of this.

**Manual steps to actually appear on Google/Bing** (one-off):
1. [Google Search Console](https://search.google.com/search-console) → add property
   `https://bussalamanca.juanman.tech` → verify with the HTML-tag method: set
   `NUXT_PUBLIC_GSC_VERIFICATION=<token>` on the web container (or use DNS TXT).
2. Submit `https://bussalamanca.juanman.tech/sitemap_index.xml` in Search Console → Sitemaps,
   then *URL inspection → Request indexing* for `/`.
3. [Bing Webmaster Tools](https://www.bing.com/webmasters): import from Search Console, or set
   `NUXT_PUBLIC_BING_VERIFICATION=<token>`. Bing feeds DuckDuckGo/Ecosia.
4. Get a few inbound links (GitHub README ✔, juanman.tech, Salamanca forums/Reddit) — a brand-new
   domain with zero backlinks is the usual reason a site never shows up.

Env vars: `NUXT_SITE_URL` (default `https://bussalamanca.juanman.tech`), `NUXT_SITE_INDEXABLE=false`
for staging (emits `noindex` + blocking robots.txt).

## 🔄 CI/CD

* `docker-publish.yml` — builds & pushes the skill image to GHCR on every push to `main`.
* `web-docker-publish.yml` — same for the web app.
* `release.yml` — semantic-release (version bump, changelog, GitHub release).
* `deploy-lambda.yml` — legacy AWS Lambda deployment, `workflow_dispatch` only and stale; the
  endpoint is now the Docker container. See the note at the top of the file.

## 🧪 Testing

* Skill: `npm test`; or `npm run test:local` against a locally running server (see above).
* Web: `npm test` in `web/`; browser checks in [`web/tests/e2e`](web/tests/e2e/README.md).
* Alexa simulator: *Developer Console → Test* (use `ask dialog` for multi-turn).
* SIRI raw data: `npm run test:siri`.

## ⚠️ Disclaimer

This project is **not affiliated** with *Salamanca de Transportes* or the City Council of
Salamanca. It is an independent, open-source project that uses publicly available data.
Arrival times are estimations provided by the operator's public service.

## 🔒 Privacidad

La política completa está en https://bussalamanca.juanman.tech/privacy.

La skill guarda los números de parada favoritos asociados al identificador anónimo de
usuario que proporciona Alexa. Como mucho guarda cinco. No guarda el nombre, la dirección
ni el correo.

Para "paradas cercanas" pide permiso para usar la ubicación o la dirección del dispositivo que
hay en la app de Alexa. Se usan solo en esa petición, para encontrar las paradas del catálogo, y
no se escriben en la base de datos ni se comparten con nadie. Si no se concede el permiso, la
skill ofrece buscar por calle o por número.

Si añades el widget del Echo Show, la skill guarda también el identificador anónimo que Alexa da
a ese dispositivo, para enviarle los próximos autobuses. Se borra al quitar el widget.

## 📄 License

MIT.

<br>

## 💖 Support this project
If you found this project helpful, please consider supporting it!

[![GitHub Sponsor](https://img.shields.io/badge/Sponsor-JuanmanDev-ea4aaa?style=for-the-badge&logo=github)](https://github.com/sponsors/JuanmanDev) [![Ko-fi](https://img.shields.io/badge/Ko--fi-F16061?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/juanmandev) [![PayPal](https://img.shields.io/badge/PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://paypal.me/juanmandev)

<br>
