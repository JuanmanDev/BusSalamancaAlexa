# Deployment Guide for Bus Salamanca Alexa

This project is now Dockerized and ready to be deployed on your local server.

## Where it runs (since 21 Dec 2026)

On the home server (`192.168.2.3`, Proxmox VM), not on Oracle any more: salamancadetransportes.com
refuses Oracle Cloud's whole network (Cloudflare `error code: 1005`) while a home connection is
served normally.

* `/docker/bussalamanca/docker-compose.yml` runs both containers on a private network
  (`bussalamanca`): `bus-salamanca-web` (published on `127.0.0.1:13531`) and `bus-salamanca`, the
  skill (`3535`). The skill reads the web at `http://bus-salamanca-web:3000`.
* Data: web in `/docker/bussalamancaweb/data` (catalogue snapshots, arrival model, map tiles and
  pictures, map signing key), skill in `/docker/bussalamanca/data/storage.db`. Widget credentials in
  `/docker/bussalamanca/.env` (chmod 600).
* Traefik file routes in `/docker/traefik/configurations/domain_bussalamanca.yml`:
  `bussalamanca.juanman.tech` and `bussalamanca.pj4.duckdns.org` → web, `bus-alexa.juanman.tech`
  and `mcp.bussalamanca.juanman.tech` → skill, certificates by HTTP-01 (`le-http`). Always on: no
  Sablier (a cold start exceeds Alexa's 8 s) and no geoblock (Amazon calls from AWS abroad).
* DNS: the three `juanman.tech` names are CNAMEs to `pj4.duckdns.org` in Vercel, so a new home IP
  needs no DNS change.
* Images: there is no Watchtower at home. After CI publishes, set the image tags in the compose
  file to `ghcr.io/juanmandev/bussalamancaalexa{,-web}:latest` (or keep building locally) and run
  `docker compose pull && docker compose up -d`.

If the home network is ever refused too, the web can call the API through a relay:
`TRANSPORTES_BASE_URL` replaces `https://salamancadetransportes.com` as the base URL. The client
also pauses all calls for 10 minutes after a 403/429 (30 s after other failures) instead of
hammering a site that has started refusing (Oracle kept sending ~10,000 calls an hour after the refusals began).

The Oracle sections below are kept for reference.

## Prerequisites

- **Docker** and **Docker Compose** installed on your server.
- **Traefik** (or another reverse proxy) configured to handle SSL and route requests to this container.
- **Alexa Developer Console** account to configure the endpoint.

## 1. Data Persistence (SQLite)

The application uses SQLite to store user preferences (stop numbers).
The Docker container expects a volume mounted at `/data`.
The database file will be created at `/data/storage.db` inside the container.

## 2. Docker Deployment

### Manual Run

```bash
docker run -d \
  --name bus-salamanca \
  -p 3000:3000 \
  -v ./data:/data \
  ghcr.io/juanmandev/bussalamancaalexa:latest
```

### Docker Compose (Recommended)

This is the live deployment on the Oracle ARM host (`/docker/bussalamancaalexa/docker-compose.yml`),
where the skill backend sits next to the Nuxt web app behind the same Traefik:

```yaml
services:
  web:
    image: ghcr.io/juanmandev/bussalamancaalexa-web:latest
    container_name: bussalamancaalexa-web
    restart: unless-stopped
    networks: [traefik-public]
    environment:
      # Last-known-good stop and line catalogues. SIRI answers with an empty catalogue outside
      # bus service hours, which would otherwise strip every stop name from the site and shrink
      # the sitemap to a handful of URLs until it recovered.
      - NUXT_DATA_DIR=/data
    volumes:
      - ./web-data:/data
    labels:
      - traefik.enable=true
      - traefik.http.routers.bussalamanca.rule=Host(`bussalamanca.79.72.51.163.nip.io`) || Host(`bussalamanca.juanman.tech`)
      - traefik.http.routers.bussalamanca.entrypoints=websecure
      - traefik.http.routers.bussalamanca.tls.certresolver=myresolver
      - traefik.http.services.bussalamanca.loadbalancer.server.port=3000

  alexa:
    image: ghcr.io/juanmandev/bussalamancaalexa:latest
    container_name: bussalamancaalexa-skill
    restart: unless-stopped
    networks: [traefik-public]
    environment:
      - VERIFY_SIGNATURE=true
      - ALEXA_SKILL_ID=amzn1.ask.skill.ec146a34-f92a-4889-893f-c245bedfd6cc
    volumes:
      - ./bus-data:/data
    labels:
      - traefik.enable=true
      - traefik.http.routers.bussalamanca-alexa.rule=Host(`bus-alexa.79.72.51.163.nip.io`) || Host(`bus-alexa.juanman.tech`)
      - traefik.http.routers.bussalamanca-alexa.entrypoints=websecure
      - traefik.http.routers.bussalamanca-alexa.tls.certresolver=myresolver
      - traefik.http.services.bussalamanca-alexa.loadbalancer.server.port=3000

networks:
  traefik-public:
    external: true
```

Since the `mejora-radical` branch the skill reads every arrival from the web app, so the `alexa`
service should get `WEB_API_URL=http://bussalamancaalexa-web:3000` (same docker network, no Traefik/TLS hop).
Use the container name, not the service name `web`: `traefik-public` is shared with other
projects whose service is also called `web` (on 21 Dec 2026 three containers answered to it), so
`http://web:3000` could reach another app, which answered 401, and the skill then said the bus
service was down;
without it, it reads the public site. The web's `/data` volume now also keeps the arrival model
(`arrival-model.json`): keep it mounted or the learnt history starts over on every deploy. Other
web switches (`ARRIVAL_FOLLOW_UP`, `TRAFFIC_CLOSURES`) are described in [web/README.md](web/README.md).

The Echo Show live map adds two caches to that volume, `tiles/` (map tiles, a month) and
`alexa-maps/` (rendered pictures, a day); both rebuild themselves if deleted. The skill can take
`PUBLIC_WEB_URL` if the website ever moves (the Echo downloads the map picture from it; default
`https://bussalamanca.juanman.tech`). See [ALEXA_PLUS.md](ALEXA_PLUS.md#5-live-map-on-the-echo-show).

The `nip.io` host resolves to the server IP without any DNS record, so the endpoint can be
tested before `bus-alexa.juanman.tech` (an A record to the same IP) has propagated. Both get a
real Let's Encrypt certificate, which is what Alexa requires.

Watchtower on the host pulls new `:latest` images automatically, so a merge to `main` reaches
production a few minutes after CI publishes the ARM64 image.

## 3. Alexa Configuration

1. Go to the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask).
2. Select your Skill (`Bus Salamanca`).
3. Go to **Build** > **Endpoint**.
4. Select **HTTPS**.
5. In **Default Region**, enter `https://bus-alexa.juanman.tech/`.
6. In **SSL Certificate Type**, select "My development endpoint has a certificate from a trusted certificate authority" (since Traefik/Let's Encrypt provides valid certs).
7. Save Endpoints.
8. Upload the manifest and the interaction model from `skill-package/` (see [ALEXA_PLUS.md](ALEXA_PLUS.md)) and make sure **CanFulfillIntentRequest** and **APL** interfaces are enabled.

The container exposes `GET /health` for Docker/Traefik health checks and `GET /openapi.yaml` describing the REST endpoints used for Alexa+ Actions.

## 4. Local Testing

You can verify the image locally before deploying:

1. Build the image:
   ```bash
   docker build -t bus-salamanca .
   ```
2. Run it with signature verification disabled (local only!):
   ```bash
   docker run -p 3000:3000 -e VERIFY_SIGNATURE=false bus-salamanca
   ```
3. Run the smoke tests:
   ```bash
   npm run test:local
   ```
   15 cases (LaunchRequest, intents with word-number slots, CanFulfillIntentRequest, an Alexa+ sized
   envelope, an oversized body, …) must pass. `npm test` covers the same and more in process,
   without a server.
