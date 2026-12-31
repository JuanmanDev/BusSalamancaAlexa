/**
 * The pictures of the skill's page in the Alexa store (Developer Console -> Distribution ->
 * Detail Page Images: 1280 x 800, no links in them). The answers and the map screens are the real
 * ones of a skill running locally, so take them in service hours, or there are no buses to show.
 * The widget shows the sample times of apl-html.mjs. In `pantallas/`, each screen at each Echo Show
 * size, for anything else that needs them.
 *
 *     PORT=3977 STORAGE=memory VERIFY_SIGNATURE=false npx tsx src/server.ts
 *     SKILL=http://localhost:3977 node scripts/build-store-images.mjs [output directory]
 *
 * It saves two favourite stops for a made-up user: never point it at production.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { esc, root, screenHtml, widgetHtml, widgetStates } from './apl-html.mjs';
import { ask } from './ask-skill.mjs';

const out = resolve(process.argv[2] ?? join(root, 'docs/alexa-store'));
const work = mkdtempSync(join(tmpdir(), 'alexa-store-'));
mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const WIDTH = 1280, HEIGHT = 800;

/** Sizes in dp. The new Echo Show 8 and 11 have more pixels, but are taken to lay out like the 1280 x 800 ones. */
const DEVICES = {
    'echo-show-5': [960, 480],
    'echo-show-8-10-11': [1280, 800],
    'echo-show-15-21': [1920, 1080],
    'echo-show-15-21-vertical': [1080, 1920],
};
const SCREENS = {
    parada: ['CheckAnyStopIntent', { stopNumber: '28' }],
    linea: ['ShowMapIntent', { lineNumber: '4' }],
    red: ['ShowMapIntent', {}],
    calle: ['SearchStreetIntent', { street: 'Gran Vía' }],
};

/** A screen of the skill reduced to `width`, in the frame of the store pictures. */
const framed = (answer, size, width) => `<div class="screen">${screenHtml(answer.apl, size, width)}</div>`;

const talk = lines => `<div class="talk">${lines.map(([who, text]) => `<p class="${who}">${esc(text)}</p>`).join('')}</div>`;
const widget = state => `<div class="screen" style="width:328px;height:552px">${widgetHtml(widgetStates[state])}</div>`;

const page = ({ title, text, body, side, height = HEIGHT }) => `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}
body{margin:0;width:${WIDTH}px;height:${height}px;overflow:hidden;background:#15803d;color:#fff;font-family:"Amazon Ember","Segoe UI",sans-serif}
main{height:100%;padding:44px 64px 0;display:flex;flex-direction:column;align-items:center;gap:26px;text-align:center}
main.side{flex-direction:row;align-items:center;justify-content:space-between;gap:44px;padding:0 64px;text-align:left}
main.side header{width:410px;flex:none}
h1{margin:0;font-size:50px;line-height:1.1;font-weight:700;letter-spacing:-.5px;text-wrap:balance}
header p{margin:10px 0 0;font-size:25px;line-height:1.35;color:#dcfce7}
main.side header p{margin-top:20px}
.screen{overflow:hidden;border-radius:10px;flex:none;text-align:left;box-shadow:0 0 0 8px #0b1220,0 22px 50px rgba(0,0,0,.35)}
.talk{flex:1;display:flex;flex-direction:column;gap:20px;font-size:25px;line-height:1.38}
.talk p{margin:0;padding:18px 26px;border-radius:26px;max-width:88%;text-wrap:balance}
.you{align-self:flex-end;background:#fff;color:#14532d;font-weight:600;border-bottom-right-radius:6px!important}
.skill{align-self:flex-start;background:#0b1220;border-bottom-left-radius:6px!important}
.widgets{display:flex;gap:32px}
.devices>*{flex:none}
.devices{display:flex;gap:38px;align-items:center;padding-top:20px}
.devices>div:first-child{display:grid;gap:36px}
.devices .screen{box-shadow:0 0 0 7px #0b1220,0 16px 36px rgba(0,0,0,.35)}
</style><main class="${side ? 'side' : ''}"><header><h1>${title}</h1><p>${text}</p></header>${body}</main>`;

// One after another: the favourites are kept in the order they are saved.
await ask('AddStopIntent', { stopNumber: '199' });
await ask('AddStopIntent', { stopNumber: '28' });
const [oneLine, favourites, street] = await Promise.all([
    ask('CheckLineIntent', { lineNumber: '9', stopNumber: '28' }),
    ask('ListFavoritesIntent'),
    ask('SearchStreetIntent', { street: 'Gran Vía' }),
]);
const shown = {};
for (const [device, size] of Object.entries(DEVICES)) {
    shown[device] = Object.fromEntries(await Promise.all(Object.entries(SCREENS).map(async ([name, [intent, slots]]) => {
        const answer = await ask(intent, slots, size);
        if (name !== 'calle' && !answer.apl?.datasources?.mapData) throw new Error(`${device}, ${name}: no map in the answer; are there buses now?`);
        return [name, answer];
    })));
}
if (/podría|puede/.test(shown['echo-show-8-10-11'].parada.speech)) throw new Error('A bus is in doubt right now: not a good moment for the pictures, try again in a while');
const show8 = DEVICES['echo-show-8-10-11'];
const { parada: stop, linea: line } = shown['echo-show-8-10-11'];

const pictures = {
    '1-parada': page({
        title: 'Tu parada, en directo', text: 'Cuánto falta para cada autobús y por dónde viene',
        body: framed(stop, show8, 960),
    }),
    '2-pregunta': page({
        side: true, title: 'Pregunta y sal a tiempo', text: 'Por una parada o por una sola línea. Te dice los minutos y si el autobús está cerca.',
        body: talk([
            ['you', 'Alexa, pregunta a Bus Salamanca cuándo llega el 9 a la parada 28'], ['skill', oneLine.speech],
            ['you', 'Alexa, pide a Bus Salamanca la parada 28'], ['skill', stop.speech],
        ]),
    }),
    '3-mapa': page({
        title: 'El recorrido de cada línea', text: '«Alexa, dile a Bus Salamanca que me enseñe la línea 4»',
        body: framed(line, show8, 960),
    }),
    '4-paradas': page({
        side: true, title: '¿No sabes el número?', text: 'Guarda hasta cinco paradas favoritas, busca por calle o pide las que tienes cerca.',
        body: talk([
            ['you', 'Alexa, pide a Bus Salamanca paradas de Gran Vía'], ['skill', street.speech],
            ['you', 'Alexa, pide a Bus Salamanca mis paradas favoritas'], ['skill', favourites.speech],
        ]),
    }),
    '5-widget': page({
        side: true, title: 'Siempre a la vista', text: 'Añade el widget a tu Echo Show y verás los próximos autobuses de tu parada sin preguntar.',
        body: `<div class="widgets">${widget('stop')}${widget('two')}</div>`,
    }),
    // A sixth one, to swap for any of the others: the store takes five.
    '6-echo-show': page({
        title: 'Se adapta a tu Echo Show', text: 'Del más pequeño al más grande, y también en vertical',
        body: `<div class="devices"><div>${framed(shown['echo-show-5'].parada, DEVICES['echo-show-5'], 330)}${framed(line, show8, 330)}</div>${framed(shown['echo-show-15-21'].parada, DEVICES['echo-show-15-21'], 450)}`
            + `${framed(shown['echo-show-15-21-vertical'].parada, DEVICES['echo-show-15-21-vertical'], 255)}</div>`,
    }),
    'video-miniatura': page({
        height: 720, title: 'Tu bus, en directo', text: 'En la parada, en el mapa y con solo preguntar',
        body: framed(stop, show8, 850),
    }),
};

// Every screen on its own, as large as the device shows it.
const screens = Object.entries(shown).flatMap(([device, answers]) => Object.entries(answers).map(([name, answer]) => ({
    name: `pantallas/${device}-${name}`, size: DEVICES[device],
    html: `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#000;overflow:hidden;font-family:"Amazon Ember","Segoe UI",sans-serif}</style>${screenHtml(answer.apl, DEVICES[device], DEVICES[device][0])}`,
})));
mkdirSync(join(out, 'pantallas'), { recursive: true });
const queue = [...Object.entries(pictures).map(([name, html]) => ({ name, html, size: [WIDTH, name === 'video-miniatura' ? 720 : HEIGHT] })), ...screens];

// Four at a time: each one is a whole Chrome.
await Promise.all([1, 2, 3, 4].map(async () => {
    for (let job; (job = queue.shift());) {
        const file = join(work, `${job.name.replace('/', '-')}.html`);
        writeFileSync(file, job.html);
        await promisify(execFile)(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${file}-chrome`, `--window-size=${job.size}`, `--screenshot=${join(out, `${job.name}.png`)}`, pathToFileURL(file).href]);
    }
}));
console.log(out);
