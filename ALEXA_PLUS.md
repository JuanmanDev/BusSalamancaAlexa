# Bus Salamanca on Alexa+ (LLM-based Alexa)

This document explains what changed in Alexa+, why the skill stopped opening for some
users, and what this repository does about it.

## What Amazon says (as of 2026)

* Existing custom skills **keep working on "original" Alexa** and Amazon has announced no
  forced migration or deprecation of custom skills, cards or APL
  ([Introducing AI-native SDKs for Alexa+](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2025/02/new-alexa-announce-blog),
  [Deprecated features](https://developer.amazon.com/en-US/docs/alexa/ask-overviews/deprecated-features.html)).
* On **Alexa+** the assistant is an LLM. It decides *itself* whether a request should be
  routed to a skill, based on the skill's **name, description, example phrases, keywords and
  interaction model**, and on the skill answering `CanFulfillIntentRequest` correctly.
  "Alexa, abre Bus Salamanca" is no longer a guaranteed literal command – the model may
  answer with its own knowledge, ask a clarifying question or say it cannot do that.
* Amazon asks developers that want their **existing skill to be considered for direct
  invocation on Alexa+** to submit it through the evaluation form linked from the blog post
  above (section *"Existing skills"*). **This is a manual step the skill owner must do in the
  developer console / that form – it cannot be done from code.**
* A bus skill does not fit an Alexa+ category (reservas, comida, taxi, entradas). The path
  Amazon documents for any other service is the **MCP Toolkit**: Alexa+ connects to a
  Streamable HTTP MCP server (protocol `2025-11-25`), reads the tool descriptions and calls
  them. Round trip under 500 ms, no OAuth when the data is public.
  ([MCP Toolkit](https://developer.amazon.com/docs/alexaplus/add-ons/mcp-toolkit-overview),
  [choose an approach](https://developer.amazon.com/docs/alexaplus/add-ons/choose-the-proper-alexaplus-integration-approach)).
  Publishing the add-on needs the Alexa AI CLI and an allowlisted developer account. That
  step is not something this repository can do.
* The older Action SDK (`openapi.yaml`, `/api/action/...`) stays available for other agents.
  Alexa+ does not call it.

## What changed in this repository

### 1. Skill code (`src/`)

| Change | Why it matters on Alexa+ |
|---|---|
| `CanFulfillIntentRequest` handler + `CAN_FULFILL_INTENT_REQUEST` interface in the manifest | Lets Alexa route *name-free* requests ("¿cuándo llega el autobús a la parada 199?") to the skill. |
| Robust slot parsing (`src/utils/StopNumberParser.ts`) | The LLM fills slots liberally: `"ciento noventa y nueve"`, `"parada 199"`, `"la 199"`, `"?"`. Classic `Number(slot.value)` returned `NaN` and the skill looked broken. |
| Explicit `shouldEndSession` on every response, `reprompt` only when a question was asked | Alexa+ rejects/ends sessions that are left half-open (speech with no reprompt and `shouldEndSession=false`). |
| `AMAZON.FallbackIntent`, `RepeatIntent`, `Yes/NoIntent`, `NavigateHomeIntent` + catch-all `UnknownIntentHandler` | Alexa+ frequently sends built-in intents the old model never sent. Previously they hit the generic error handler. |
| `StopNumberOnlyIntent` + `pendingAction` session attribute | Users can answer "la 199" after the skill asks for a stop number. |
| Single card per response (was `withSimpleCard` **and** `withStandardCard`) | Two cards is an invalid response; the LLM layer is stricter than classic Alexa about invalid JSON. |
| SIRI timeout 8 s → 5.5 s (`SIRI_TIMEOUT_MS`) | Alexa allows 8 s total; the old timeout left zero headroom → "the skill is not responding". |
| Alexa body limit 100kb → 2mb (`src/server.ts`) | Alexa+ sends the conversation in the envelope. The old parser answered `PayloadTooLargeError` and the skill never ran. Classic requests are smaller, so only Alexa+ failed. |
| Speech includes stop address, shorter texts | LLM summarises spoken output; concise, well-formed text survives better. |
| Request/response logging interceptors | See exactly what Alexa+ sends (`[REQ] type=… intent=… slots=…`). |
| `ALEXA_SKILL_ID` env → `withSkillId()` | Recommended security hardening. |
| `CanFulfillIntentRequest` ignores slots the model does not use | Alexa+ adds slots (a city, a time). Marking them `NO` turned a request we can answer into `MAYBE`, and the router skipped the skill. |
| `ListFavoritesIntent`, `NearbyStopsIntent`, `SearchStreetIntent` | "mis paradas favoritas", "paradas cercanas" (pide la ubicación y no la guarda) y "paradas de Gran Vía". La ayuda las ofrece. Alexa+ sin la skill abierta usa `search_stops` y `nearby_stops` en el MCP. |
| "Paradas cercanas" on an Echo uses the device address (`read::alexa:device:all:address`) | An Echo is fixed and never sends GPS, so asking for geolocation looped forever. The address is matched against the stop names (they carry their street), never geocoded by a third party, never stored. The consent card names the address permission only with `ALEXA_ADDRESS_PERMISSION=1`, to be set once the certified manifest declares it. |

### 2. Skill package (`skill-package/`)

* `skill.json` – manifest with a long natural-language **description**, **keywords**, example
  phrases and both interfaces (`ALEXA_PRESENTATION_APL`, `CAN_FULFILL_INTENT_REQUEST`).
  The LLM reads these to decide when to use the skill – keep them descriptive.
* `interactionModels/custom/es-ES.json` – interaction model with ~120 sample utterances written
  as **questions, verbs and nouns** ("cuándo llega…", "consulta…", "parada 199"), the new
  `StopNumberOnlyIntent`, `AMAZON.FallbackIntent` (sensitivity LOW) and the other built-ins.

Deploy them with the [ASK CLI](https://developer.amazon.com/en-US/docs/alexa/smapi/quick-start-alexa-skills-kit-command-line-interface.html):

```bash
npm i -g ask-cli
ask configure
SKILL=amzn1.ask.skill.ec146a34-f92a-4889-893f-c245bedfd6cc
ask smapi update-skill-manifest -s $SKILL -g development --manifest "file:skill-package/skill.json"
ask smapi set-interaction-model -s $SKILL -g development -l es-ES --interaction-model "file:skill-package/interactionModels/custom/es-ES.json"
# both are asynchronous; poll them
ask smapi get-skill-status -s $SKILL --resource manifest
ask smapi get-skill-status -s $SKILL --resource interactionModel
```

Two things Amazon rejects that are easy to trip over: `smallIconUri` must be 108x108 and
`largeIconUri` 512x512 (both are served from the web app, `/alexa-icon-*.png`), and
`fallbackIntentSensitivity` is only supported in English and German locales, so es-ES must not
carry it.

…or paste the JSON into the developer console (*Build → Interaction Model → JSON Editor*).
After changing the model, **rebuild it in the console and re-certify** the skill so the live
version gets the new utterances/interfaces.

### 3. Where it runs

**Update 21 Dec 2026:** moved again, to the home server — see [DEPLOY.md](DEPLOY.md#where-it-runs-since-21-dec-2026).
Same hostnames (`bus-alexa.juanman.tech`, `mcp.bussalamanca.juanman.tech`), so no endpoint change
in the console. The Oracle containers are stopped. What follows is the September history.

The skill backend used to be an AWS Lambda (`arn:aws:lambda:eu-west-1:…:function:BusSalamanca`),
and the workflow that deployed it had been broken since the code moved to Express — it zipped a
`dist/index.js` that no longer exists — so the live skill was answering from a stale zip. It now
runs as the `alexa` service on the Oracle ARM host beside the web app (see [DEPLOY.md](DEPLOY.md)),
at `https://bus-alexa.juanman.tech/`.

Done, in the *development* stage of the skill:

* manifest uploaded — endpoint `https://bus-alexa.juanman.tech/`, `CAN_FULFILL_INTENT_REQUEST`
  and `ALEXA_PRESENTATION_APL` enabled;
* es-ES interaction model uploaded and built (113 sample utterances, `StopNumberOnlyIntent`
  and the built-ins);
* verified against the live endpoint with `ask smapi invoke-skill-end-point`: `LaunchRequest`
  asks for a stop and keeps the session open, `CanFulfillIntentRequest` answers `YES` for
  `"ciento noventa y nueve"`, and `CheckAnyStopIntent` with `"parada ciento noventa y nueve"`
  answers with stop 199, its address and the next arrival.

### 4. What is left, and only the skill owner can do it

1. **Publish.** Certification `4fdSrfhV` passed on 4 Sep 2026, but the skill was submitted with
   manual publishing and was never published: on 21 Dec 2026 the *live* manifest still pointed
   at the old Lambda (`arn:aws:lambda:eu-west-1:…:function:BusSalamanca`) with only the APL
   interface, no `CAN_FULFILL_INTENT_REQUEST`. Every real user reaches that stale Lambda; only
   the development stage reaches the Oracle host. Development has moved on since (favourites,
   nearby stops, streets, the live map), so re-submit rather than publish the September build.
   In *testing instructions* mention that the skill answers `CanFulfillIntentRequest`, works
   name-free, and that on an Echo Show the stop answer and "muéstrame el mapa" keep the session
   open without the microphone to move the buses.
2. **Fill in Amazon's Alexa+ existing-skill evaluation form** (link in the Feb-2025 blog post).
3. Watch the server logs for `[REQ]` lines — new intents and slot formats coming from Alexa+
   show up there first:
   ```bash
   ssh -F /dev/null -i ~/.ssh/id_rsa opc@79.72.51.163 'docker logs -f bussalamancaalexa-skill'
   ```

Two notes on the move off Lambda: the skill's availability is now the server's availability,
where Lambda was managed; and stop preferences live in SQLite on that host (`/data/storage.db`,
bind-mounted from `/docker/bussalamancaalexa/bus-data`), not in DynamoDB, so users who saved a
stop under the Lambda version start empty.

### 5. Live map on the Echo Show

The website's live map, as close as APL allows. On an Echo Show (rectangular screen, at least
900×440 dp) the answer for a stop shows its arrivals on the left and a map on the right, centred
on the stop, with the routes of the lines calling there and their buses moving. "Muéstrame el
mapa" shows the whole network full screen, and "mapa de la línea 4" one line. A round Echo Spot,
a speaker, or a failure to get the map in time keeps the classic card.

How it works, since APL has no map component and no scripting:

* **The picture** — `GET /api/alexa/map.jpg` on the web app renders the frame with sharp:
  OpenStreetMap tiles (inverted greys for the dark theme, which reads like the website's dark
  style), the routes in the website's line colours, and the stops (the stop asked for drawn as
  on the website, one slice per line). Tiles are fetched by the server only and kept on disk for
  a month under `NUXT_DATA_DIR/tiles`; pictures for a day under `NUXT_DATA_DIR/alexa-maps`.
  CARTO's raster basemaps now answer "API KEY REQUIRED" tiles without a key; another provider
  can be set with `NUXT_MAP_TILE_URL` / `NUXT_MAP_TILE_PX`.
* **The frame** — `GET /api/alexa/map?stop=|line=&w=&h=` answers the frame (centre, integer zoom,
  size in dp), the picture's URL and the buses already placed on it. Projection is Web Mercator,
  the same maths as the tiles (`web/server/utils/mapFrame.ts`, unit-tested).
* **The buses** — one pill per bus, line colour and number, drawn by the device over the picture.
  APL cannot add components to a shown document, so there is a pool of slots; the slot table
  travels in the session attributes (`src/utils/MapAPL.ts`).
* **Moving them** — the document sends a `mapTick` UserEvent; the skill reads
  `GET /api/alexa/vehicles` for the frame and answers with `ExecuteCommands` that slide each bus
  (`AnimateItem` on `transform`, 5 s, linear) and then send the next `mapTick`. `handleTick`
  cannot do this: APL runs tick handlers in fast mode, where `SendEvent` is ignored. The stop
  panel's arrivals are refreshed every 30 s. The loop stops after 10 minutes, and a tick from a
  map already replaced is dropped (each map has a generation id).
* **The session** — map responses leave `shouldEndSession` unset, the one exception in the skill:
  on a screen device that keeps the session (and the UserEvents) alive without opening the
  microphone. "Alexa, para" ends it.

`PUBLIC_WEB_URL` (default `https://bussalamanca.juanman.tech`) is where the Echo downloads the
picture from; `WEB_API_URL` stays the internal address. The interaction model gains
`ShowMapIntent` (optional `lineNumber`), which has to be uploaded and built like any model change.

Checked on 21 Dec 2026 in the developer console's APL authoring tool (Amazon's own renderer) at
1280×800 and 960×480: panel, map picture and bus pills render as intended. That check caught one
bug: `background` on a Container is not drawn, so backgrounds now sit on Frames. Not yet seen on
an Echo Show, and the refresh loop (UserEvent → ExecuteCommands) can only be tried once deployed:
the authoring tool has no skill behind it.

### 6. Alexa+ on Spanish devices (December 2026)

On the owner's Echo Show 8 with Alexa+ (Español de España), "Alexa, abre Bus Salamanca" answers
**"Lo siento, este dispositivo no es compatible con Bus Salamanca"**, and no request reaches the
backend — for the development stage *and*, after publishing certification `4fdSrfhV` on 21 Dec
2026, for the live stage. The same skill works in the console simulator and through
`invoke-skill-end-point`. Ruled out: device language, the widget interfaces (removed and
restored), viewports, the backend. Same symptom, unresolved, on
[Stack Overflow](https://stackoverflow.com/questions/79992022). The block is in Amazon's
invocation/device-support layer for Alexa+; the documented way forward is Alexa developer support.

### 7. Alexa+ add-on (the MCP server)

`POST /mcp` is the surface Alexa+ calls. It already speaks Streamable HTTP and protocol
`2025-11-25`. What Alexa+ needs on top of a generic MCP server, and what `src/mcp/server.ts`
now sends:

* server `instructions` naming Salamanca, Spanish, and the "service down" failure, so the
  orchestrator does not invent minutes or treat a SIRI outage as "no buses";
* each tool description says **when to call it** and what it must not be used for;
* `readOnlyHint` / `idempotentHint` / `openWorldHint`, because these are live lookups;
* a Spanish `summary` in every result, which is the sentence Alexa says, plus the fields;
* stop numbers accepted as digits or as spoken Spanish ("ciento noventa y nueve").

Hardened after watching what an LLM orchestrator does with it:

* the first content block is exactly the `summary`, short enough to be read aloud (the detail
  block only appears with more than three buses), with no arrows or symbols;
* minutes come from the web app's corrected arrival, the same one the website, the skill and the
  widget show; an uncertain one is said as "unos 12 minutos" or "5 a 9 minutos", and the
  instructions tell the model to repeat it like that instead of turning it into an exact minute;
* a street closure on a bus's route (city open data) is said once at the end;
* stop numbers also digit by digit ("uno nueve nueve", "1 9 9"), with filler words around them,
  or as a street name: one match answers it, several ask which one;
* a stop that does not exist gets "No existe la parada N", never "no hay autobuses";
* fast: once the stop catalogue is cached (it is warmed at start), a call is one request to the
  web app, with a 4 s timeout; if the web app cannot answer, the tool says the service is down
  instead of guessing. (The classic skill also falls back to SIRI directly, within 6.5 s.)

Public URL, no account linking (the timetable is public):

```
https://mcp.bussalamanca.juanman.tech/mcp
```

Registering it as an Alexa+ add-on is the part only the skill owner can do, and only with
an allowlisted Amazon developer account
([build with a coding assistant](https://developer.amazon.com/docs/alexaplus/add-ons/build-an-alexa-add-on-with-your-coding-assistant)):

```bash
npm install -g @alexa-ai/cli@latest
alexa-ai auth
```

The CLI's `new mcp` flow is interactive: it connects to
`https://mcp.bussalamanca.juanman.tech/mcp`, lists the tools and asks you to confirm the
add-on name, descriptions and example phrases before uploading. The
[coding-assistant guide](https://developer.amazon.com/docs/alexaplus/add-ons/build-an-alexa-add-on-with-your-coding-assistant)
walks through that. It needs Node 24 and runs on macOS or Linux.

Until that add-on is published, Alexa+ can still open the classic skill by name
("abre Bus Salamanca") once the live stage is re-certified. Name-free questions
("¿cuándo llega el autobús a la parada 199?") depend on the add-on or on Amazon accepting
the existing-skill evaluation form.

## Testing locally

Everything that does not need Amazon runs in process, against a fake web API and a fake SIRI
(no server to start, no credentials, no network):

```bash
npm test   # skill (launch, intents with word/digit numbers, Alexa+ extra intents, CanFulfill),
           # MCP tools, the HTTP app (Alexa endpoint, Action API, /mcp), number parser, phrasing
```

Against a running server (`STORAGE=memory` skips the sqlite3 native module):

```bash
STORAGE=memory VERIFY_SIGNATURE=false WEB_API_URL=http://localhost:3000 npm run dev   # terminal 1
TEST_URL=http://localhost:3000/ npm run test:local                                     # terminal 2, 15 cases
```

(`WEB_API_URL` points at a local `web/` server; without it the skill reads the public site.)
