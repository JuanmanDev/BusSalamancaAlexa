# Bus Salamanca — Web App (Nuxt 4)

Live: https://bussalamanca.juanman.tech/ — part of [BusSalamancaAlexa](https://github.com/JuanmanDev/BusSalamancaAlexa). Sponsor links: see the root README.

Look at the [Nuxt documentation](https://nuxt.com/docs/getting-started/introduction) to learn more.

## Environment

| Variable | Default | What it does |
|---|---|---|
| `NUXT_DATA_DIR` | `/data` | Writable folder for the last good stop/line catalogues and the arrival model (`arrival-model.json`, written every 2 min and on shutdown), plus the log of buses the feed announced or dropped wrongly (`ghost-buses.jsonl`), and the permanent history (`history/`, see below). Mount a volume here, or the learnt history is lost on every deploy. |
| `ARRIVAL_FOLLOW_UP` | on | `0` stops the extra SIRI read the server makes right after a bus is due at a stop someone asked about in the last 10 min (at most 40 pending). That read is how the model learns when nobody is looking. |
| `TRAFFIC_CLOSURES` | on | `0` stops reading the city's street closures (Ayuntamiento de Salamanca open data, hourly). Arrivals on lines whose route runs along a closed street are then no longer marked "approx." with the closure. |
| `TRAFFIC_CLOSURES_URL` | city's GeoJSON | Another copy of the closures GeoJSON, if the portal moves it. |

Everything read from the feed is kept for good in `history/`: every stop's answer, the arrivals detected,
ghosts and what riders were told, one JSON object per line. The day under way is a `.part.gz` with one
write a minute (`zcat`); a finished day is packed into `history/<year>/<day>.ndjson.zst` (`zstdcat`).
The first line of each file says what the fields are. At most some 2 GB a year; nothing is deleted.
With `HISTORY_READER=1` the server also reads twelve stops when nobody is looking (one every 7 s, hardly any at
night, none for hours after a refusal); set it on one server only.

`GET /api/bus/prediction-stats` shows whether the history is being written, and what the arrival model has learnt (how many arrivals, its
error against SIRI's, today's drift per line), the day type and holiday the calendar sees, and
the closures it is applying today.

## Tests

```bash
npm test        # node --test: map camera, arrival model, calendar, street closures, line shapes, route lines
```

## Street search

`/api/bus/places?q=…` finds the stops on a street and, for a street with no stop of its own
("calle Pico de Jálama"), the stops nearest to it. It reads `server/assets/places.json`, a copy of
Salamanca's named streets, squares, neighbourhoods and a few landmarks from OpenStreetMap
(© OpenStreetMap contributors, ODbL), so nothing is looked up on a third party at run time.
Regenerate it when the city changes: `node scripts/build-places.mjs`.

Abbreviations ("C/mno.", "Avda.", "Pº.") are handled by `shared/utils/stopNames.ts`, which the Alexa
skill keeps an identical copy of in `src/utils/stopNames.ts` (a test fails if they drift).

## Where a bus is between two readings

`server/utils/segmentTimes.ts` learns how long each line takes from one stop to the next, from the GPS
positions of its buses, and `server/utils/vehicleEstimate.ts` moves each bus on along its line with it. What is
learnt is kept in `NUXT_DATA_DIR/segment-times.json`; a new server starts from `server/assets/segment-times.json`.
`GET /api/bus/line/5/times` gives the times of a line, and its page of buses (`/line/5/buses`) draws them.

`node scripts/segment-times.mjs <copy of the data dir>` replays the history and says how far from the truth the
buses are drawn; with `--write` it writes the asset again.

## Line shapes

`server/utils/streetRouter.ts` draws each line along the streets a bus can use, from its stops, with
no routing service. It reads `server/assets/streets.json`, taken from OpenStreetMap
(© OpenStreetMap contributors, ODbL). Regenerate it when streets change: `node scripts/build-streets.mjs`.

The light map (`public/map-styles/white.json`) is OpenFreeMap's Positron with other colours, made by
`node scripts/build-map-style.mjs`. The styles offered in settings are listed in `app/utils/mapStyles.ts`.

## WebMCP

The page for people is `/mcp` (`app/pages/mcp.vue`), about this and about the MCP server of the skill.

`app/components/WebMcpTools.vue` offers the app's functions as tools to browser agents, only where the
browser has `document.modelContext`. While that is an origin trial, set the site's token in
`NUXT_PUBLIC_WEBMCP_TRIAL_TOKEN`.

To try them locally in Chrome, turn on `chrome://flags/#enable-webmcp-testing` and open
`http://localhost:3000`. The address of the machine on the network (`http://192.168.…`) is not a secure
context, so there are no tools there. In development the console says which of the two is missing;
DevTools → Application → WebMCP lists the tools.

## Setup

Make sure to install dependencies:

```bash
# npm
npm install

# pnpm
pnpm install

# yarn
yarn install

# bun
bun install
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev

# pnpm
pnpm dev

# yarn
yarn dev

# bun
bun run dev
```

## Production

Build the application for production:

```bash
# npm
npm run build

# pnpm
pnpm build

# yarn
yarn build

# bun
bun run build
```

Locally preview production build:

```bash
# npm
npm run preview

# pnpm
pnpm preview

# yarn
yarn preview

# bun
bun run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
