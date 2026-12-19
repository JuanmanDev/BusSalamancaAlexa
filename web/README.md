# Bus Salamanca — Web App (Nuxt 4)

Live: https://bussalamanca.juanman.tech/ — part of [BusSalamancaAlexa](https://github.com/JuanmanDev/BusSalamancaAlexa). Sponsor links: see the root README.

Look at the [Nuxt documentation](https://nuxt.com/docs/getting-started/introduction) to learn more.

## Environment

| Variable | Default | What it does |
|---|---|---|
| `NUXT_DATA_DIR` | `/data` | Writable folder for the last good stop/line catalogues and the arrival model (`arrival-model.json`, written every 2 min and on shutdown). Mount a volume here, or the learnt history is lost on every deploy. |
| `ARRIVAL_FOLLOW_UP` | on | `0` stops the extra SIRI read the server makes right after a bus is due at a stop someone asked about in the last 10 min (at most 40 pending). That read is how the model learns when nobody is looking. |
| `TRAFFIC_CLOSURES` | on | `0` stops reading the city's street closures (Ayuntamiento de Salamanca open data, hourly). Arrivals on lines whose route runs along a closed street are then no longer marked "approx." with the closure. |
| `TRAFFIC_CLOSURES_URL` | city's GeoJSON | Another copy of the closures GeoJSON, if the portal moves it. |

`GET /api/bus/prediction-stats` shows what the arrival model has learnt (how many arrivals, its
error against SIRI's, today's drift per line), the day type and holiday the calendar sees, and
the closures it is applying today.

## Tests

```bash
npm test        # node --test: map camera, arrival model, calendar, street closures
```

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
