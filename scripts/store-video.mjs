/**
 * The video of the skill's page in the Alexa store: 1280 x 720, up to 60 s, a HyperFrames project.
 *
 *     node scripts/store-video.mjs record   # asks a local skill (see ask-skill.mjs), about a minute
 *     node scripts/store-video.mjs build    # writes docs/alexa-store/video/index.html
 *     cd docs/alexa-store/video && npx hyperframes@0.10.68 render --quality high --output render.mp4
 *     ffmpeg -i render.mp4 -c:v libx264 -preset slow -pix_fmt yuv420p -b:v 2M -minrate 2M -maxrate 2M \
 *         -bufsize 4M -x264-params nal-hrd=cbr -c:a aac -b:a 192k -movflags +faststart ../video-bus-salamanca.mp4
 *
 * The last step is for Amazon's minimum of 1200 kbps, which a film this still does not reach.
 *
 * Screens, answers and bus positions are the real ones of the moment of the recording, so record in
 * service hours. Amazon's guidelines: what Alexa says is never paraphrased, and a recording that
 * says "Alexa" aloud needs their audio fingerprint, so the conversation is written, not spoken.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { esc, root, screenHtml, widgetHtml, widgetStates } from './apl-html.mjs';
import { ask, tap } from './ask-skill.mjs';

const project = join(root, 'docs/alexa-store/video');
const assets = join(project, 'assets');
/** An Echo Show 5: the largest text for a picture this size. */
const SIZE = [960, 480];
const WEB = 'https://bussalamanca.juanman.tech';
const TICK_S = 5;

/** Place of line 4 in the list of arrivals, from 1; the video taps it. */
function rowOfLine4({ document }) {
    const lines = [...JSON.stringify(document).matchAll(/"id":"arrLine\d+","text":"(\w*)"/g)].map(m => m[1]);
    return lines.indexOf('4') + 1;
}

async function record() {
    mkdirSync(assets, { recursive: true });
    await ask('AddStopIntent', { stopNumber: '199' });
    const screens = {
        stop: await ask('CheckAnyStopIntent', { stopNumber: '28' }, SIZE),
        save: await tap(['saveStop', '28'], SIZE),
        line: await tap(['openLine', '4', '28'], SIZE),
        city: await tap(['openCity', '28'], SIZE),
        street: await ask('SearchStreetIntent', { street: 'Gran Vía' }, SIZE),
    };
    if (!rowOfLine4(screens.stop.apl) || /podría|puede/.test(screens.stop.speech)) throw new Error(`Not a good moment, try again in a while: ${screens.stop.speech}`);
    const maps = {};
    for (const name of ['stop', 'line', 'city']) {
        const apl = JSON.stringify(screens[name].apl);
        const url = /https:[^"]+\/api\/alexa\/map\.jpg[^"]+/.exec(apl)?.[0];
        if (!url) throw new Error(`${name}: no map in the answer; are there buses now?`);
        writeFileSync(join(assets, `${name}.jpg`), Buffer.from(await (await fetch(url)).arrayBuffer()));
        screens[name].apl = JSON.parse(apl.replaceAll(url, `${WEB}/assets/${name}.jpg`));
        const q = new URL(url).searchParams;
        const query = new URLSearchParams({ lat: q.get('lat'), lng: q.get('lng'), z: q.get('z'), w: q.get('w'), h: q.get('h') });
        if (q.get('lines')) query.set('lines', q.get('lines'));
        maps[name] = { query, ticks: [] };
    }
    for (let i = 0; i < 12; i++) {
        const next = Date.now() + TICK_S * 1000;
        await Promise.all(Object.values(maps).map(async ({ query, ticks }) => {
            const { vehicles } = await (await fetch(`${WEB}/api/alexa/vehicles?${query}`)).json();
            ticks.push(vehicles.map(v => [v.id, v.line, v.x, v.y]));
        }));
        await new Promise(r => setTimeout(r, next - Date.now()));
    }
    const ticks = Object.fromEntries(Object.entries(maps).map(([name, m]) => [name, m.ticks]));
    writeFileSync(join(project, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), screens, ticks }));
}

/** When each part starts, in seconds. */
const AT = { ask1: 3, stop: 5.9, save: 15.3, line: 18.4, city: 23.2, ask2: 28, street: 31.1, widget: 39.6, end: 45, over: 50 };
/** About how much faster than life the buses move: enough to see it, said on screen. */
const SPEED = { stop: 4, line: 8, city: 8 };
/** Middle of the buttons tapped, in dp of the screen; the line's is moved down to its row. */
const TAPS = { save: [242, 426], line: [190, 81], city: [205, 147] };

function build() {
    const { screens, ticks } = JSON.parse(readFileSync(join(project, 'recording.json'), 'utf8'));
    for (const [from, to] of [['web/public/widget-map.jpg', 'widget-map.jpg'], ['web/public/alexa-icon-512-2.png', 'icon.png']]) copyFileSync(join(root, from), join(assets, to));

    const local = html => html.replaceAll(/url\((&#39;|')[^)]*\/([\w.-]+)\1\)/g, (_, q, file) => `url('assets/${file.replace('Background.png', 'Background.jpg')}')`);
    const tweens = [];
    TAPS.line[1] += 58 * rowOfLine4(screens.stop.apl);

    /** A map screen whose buses follow the recording. */
    function mapScreen(name, start, end) {
        const { apl } = screens[name];
        const colour = Object.fromEntries(apl.datasources.mapData.slots.map(s => [s.l, s.c]));
        const first = ticks[name][0];
        const slots = first.map(([, line, x, y]) => ({ x: x - 28, y: y - 22, o: 1, l: line, c: colour[line] }));
        const html = screenHtml({ document: apl.document, datasources: { mapData: { slots } } }, SIZE, 1120);
        // GSAP owns the position of the buses.
        const moving = html.replace(/(<div id="bus\d+" style="[^"]*?);transform:[^;"]*/g, '$1');
        const steps = Math.min(ticks[name].length - 1, Math.ceil((end - start) * SPEED[name] / TICK_S));
        first.forEach(([id], i) => {
            const path = ticks[name].slice(0, steps + 1).map(t => t.find(v => v[0] === id));
            const known = path.map((p, k) => p ?? path.slice(0, k).findLast(Boolean));
            tweens.push(`bus("#${name}-bus${i}",${JSON.stringify(known.map(p => Math.round(p[2] - 28)))},${JSON.stringify(known.map(p => Math.round(p[3] - 22)))},${start},${+(end - start - 0.02).toFixed(2)});`);
        });
        return local(moving).replaceAll(' id="', ` id="${name}-`);
    }

    const words = text => text.split(' ').map(w => `<span class="w">${esc(w)}</span>`).join(' ');
    const clip = (id, start, end, z, html, extra = '') => `<div id="${id}" class="clip ${extra}" data-start="${start}" data-duration="${+(end - start).toFixed(2)}" data-track-index="${z}" style="z-index:${z}">${html}</div>`;
    const said = (id, start, end, text) => clip(id, start, end, 20, `<p class="said">${esc(text)}</p>`, 'strip');
    const touch = (name, at) => clip(`tap-${name}`, at - 0.55, at + 0.2, 30, `<i id="dot-${name}" style="left:${80 + TAPS[name][0] * 1120 / 960}px;top:${46 + TAPS[name][1] * 1120 / 960}px"></i>`, 'full');
    const sound = (id, file, start, volume) => `<audio id="${id}" src="assets/${file}.mp3" data-start="${start}" data-duration="0.36" data-track-index="40" data-volume="${volume}"></audio>`;
    const note = (id, start, end, text) => clip(id, start, end, 12, `<p class="note">${text}</p>`, 'full');

    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=1280, height=720">
<!-- Written by scripts/store-video.mjs from recording.json. -->
<script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
<style>
@font-face{font-family:Store;font-weight:400;src:local("Segoe UI")}
@font-face{font-family:Store;font-weight:600;src:local("Segoe UI Semibold")}
@font-face{font-family:Store;font-weight:700;src:local("Segoe UI Bold")}
*{box-sizing:border-box}
html,body{margin:0;width:1280px;height:720px;overflow:hidden;background:#15803d}
#root{position:relative;width:1280px;height:720px;overflow:hidden;background:#15803d;color:#fff;font-family:Store,sans-serif}
.full{position:absolute;inset:0}
p,h1{margin:0}
h1{font-weight:700;letter-spacing:-1px;line-height:1.08}
.center{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
#hook h1{font-size:104px}
.w{display:inline-block}
.asked{background:#fff;color:#14532d;font-weight:600;font-size:38px;line-height:1.3;padding:24px 38px;border-radius:34px 34px 8px 34px}
.frame{position:absolute;left:80px;top:46px;width:1120px;height:560px;border-radius:12px;overflow:hidden;background:#0b1220}
.edge{position:absolute;left:72px;top:38px;width:1136px;height:576px;border-radius:20px;background:#0b1220;box-shadow:0 18px 44px rgba(0,0,0,.35)}
.strip{position:absolute;left:80px;top:620px;width:1120px;height:92px;display:flex;align-items:center;justify-content:center}
.said{font-size:24px;line-height:1.32;text-align:center;text-wrap:balance}
.note{position:absolute;left:0;right:0;top:8px;text-align:center;font-size:19px;color:#dcfce7}
i{position:absolute;width:54px;height:54px;margin:-27px 0 0 -27px;border-radius:50%;background:rgba(255,255,255,.55);border:3px solid #fff}
#widget-in{position:absolute;inset:0;display:flex;align-items:center;justify-content:space-between;padding:0 72px}
#widget-in h1{font-size:62px;width:380px}
#widget-in p.lead{font-size:29px;line-height:1.35;margin-top:20px;width:380px;color:#dcfce7}
.pair{display:flex;gap:32px}
.pair>div{border-radius:14px;box-shadow:0 0 0 8px #0b1220,0 18px 44px rgba(0,0,0,.35);overflow:hidden}
#end img{width:190px;height:190px;border-radius:50%;border:7px solid #fff}
#end h1{font-size:92px;margin-top:22px}
#end .asked{margin-top:28px}
#end .small{font-size:22px;margin-top:34px;color:#dcfce7}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${AT.over}" data-width="1280" data-height="720">
${clip('hook', 0, AT.ask1, 1, `<h1 id="hook-line">${words('¿Salgo ya')}<br>${words('o me da tiempo?')}</h1>`, 'full center')}
${clip('ask-stop', AT.ask1, AT.stop, 2, `<p class="asked" id="ask-stop-in">${words('Alexa, pide a Bus Salamanca la parada 28')}</p>`, 'full center')}
${clip('edge', AT.stop, AT.ask2, 3, '<div class="edge" id="edge-in"></div>', 'full')}
${clip('stop', AT.stop, AT.line + 0.5, 4, `<div class="frame" id="stop-in">${mapScreen('stop', AT.stop + 0.6, AT.line + 0.5)}</div>`, 'full')}
${clip('line', AT.line, AT.city + 0.5, 5, `<div class="frame" id="line-in">${mapScreen('line', AT.line, AT.city + 0.5)}</div>`, 'full')}
${clip('city', AT.city, AT.ask2, 6, `<div class="frame" id="city-in">${mapScreen('city', AT.city, AT.ask2)}</div>`, 'full')}
${note('note-maps', AT.stop + 0.6, AT.ask2, 'Simulación en un Echo Show 5. Autobuses a cámara rápida.')}
${note('note-street', AT.street + 0.6, AT.widget, 'Simulación en un Echo Show 5.')}
${said('said-stop', AT.stop + 0.6, AT.save, screens.stop.speech)}
${said('said-save', AT.save, AT.line, screens.save.speech)}
${said('said-line', AT.line, AT.city, screens.line.speech)}
${said('said-city', AT.city, AT.ask2, screens.city.speech)}
${clip('ask-street', AT.ask2, AT.street, 2, `<p class="asked" id="ask-street-in">${words('Alexa, pide a Bus Salamanca paradas de Gran Vía')}</p>`, 'full center')}
${clip('edge2', AT.street, AT.widget, 3, '<div class="edge" id="edge2-in"></div>', 'full')}
${clip('street', AT.street, AT.widget, 4, `<div class="frame" id="street-in" data-hold>${local(screenHtml(screens.street.apl, SIZE, 1120))}</div>`, 'full')}
${said('said-street', AT.street + 0.4, AT.widget, screens.street.speech)}
${clip('widget', AT.widget, AT.end, 7, `<div id="widget-in"><div><h1>Siempre<br>a la vista</h1><p class="lead">Con el widget de Bus Salamanca en tu Echo Show</p></div><div class="pair"><div id="w1">${local(widgetHtml(widgetStates.stop))}</div><div id="w2">${local(widgetHtml(widgetStates.two))}</div></div></div>`, 'full')}
${clip('end', AT.end, AT.over, 8, `<img id="end-icon" src="assets/icon.png" alt=""><h1 id="end-name">Bus Salamanca</h1><p class="asked" id="end-ask">Alexa, abre Bus Salamanca</p><p class="small">Gratis y sin registro. Proyecto independiente, no afiliado al operador.</p>`, 'full center')}
${['save', 'line', 'city'].map(n => touch(n, AT[n])).join('\n')}
${sound('pop1', 'pop', AT.ask1, 0.35)}
${sound('pop2', 'pop', AT.ask2, 0.35)}
${['save', 'line', 'city'].map(n => sound(`click-${n}`, 'click-soft', AT[n], 0.6)).join('\n')}
${sound('slide', 'whoosh-short', AT.widget, 0.25)}
${sound('last', 'pop', AT.end + 0.9, 0.35)}
</div>
<script>
const tl = gsap.timeline({ paused: true });
const bus = (el, x, y, at, d) => { tl.set(el, { x: x[0], y: y[0] }, 0); tl.to(el, { keyframes: { x, y, easeEach: "none" }, duration: d, ease: "none" }, at); };
const typed = (el, at, step) => tl.fromTo(el + " .w", { opacity: 0, filter: "blur(6px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.16, stagger: step, ease: "power2.out" }, at);
const rise = (el, at) => tl.fromTo(el, { y: 640 }, { y: 0, duration: 0.6, ease: "power4.out" }, at);
// The first words are there from the first frame: it is also the thumbnail.
tl.fromTo("#hook-line .w", { opacity: 0.35 }, { opacity: 1, duration: 0.2, stagger: 0.18, ease: "none" }, 0.15);
tl.to("#hook-line", { opacity: 0, filter: "blur(8px)", duration: 0.2, ease: "power2.in" }, ${AT.ask1 - 0.22});
for (const [id, at] of [["#ask-stop-in", ${AT.ask1}], ["#ask-street-in", ${AT.ask2}]]) {
  tl.fromTo(id, { scale: 0.8, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: "power4.out" }, at);
  typed(id, at + 0.15, 0.1);
}
for (const el of ["#edge-in", "#stop-in"]) rise(el, ${AT.stop});
for (const el of ["#edge2-in", "#street-in"]) rise(el, ${AT.street});
// A tap opens the next screen from the finger.
const open = (el, x, y, at) => tl.fromTo(el, { clipPath: \`circle(0px at \${x}px \${y}px)\` }, { clipPath: \`circle(1300px at \${x}px \${y}px)\`, duration: 0.5, ease: "power2.inOut" }, at);
open("#line-in", ${TAPS.line.map(v => v * 1120 / 960)}, ${AT.line});
open("#city-in", ${TAPS.city.map(v => v * 1120 / 960)}, ${AT.city});
for (const [n, at] of ${JSON.stringify(['save', 'line', 'city'].map(n => [n, AT[n]]))}) {
  tl.fromTo("#dot-" + n, { scale: 1.7, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: "power3.out" }, at - 0.5);
  tl.to("#dot-" + n, { scale: 0.75, duration: 0.1, ease: "power2.in" }, at - 0.1);
  tl.to("#dot-" + n, { opacity: 0, duration: 0.12 }, at + 0.05);
}
// The skill answers a tap on "Guardar parada" by changing the text of the button.
tl.set("#stop-saveLabel", { textContent: "★ Guardar parada" }, 0);
tl.set("#stop-saveLabel", { textContent: "✓ Guardada" }, ${AT.save});
tl.fromTo("#widget-in", { x: 1280 }, { x: 0, duration: 0.55, ease: "expo.out" }, ${AT.widget});
tl.fromTo("#w2", { x: 420 }, { x: 0, duration: 0.6, ease: "power4.out" }, ${AT.widget + 0.35});
tl.fromTo("#end-icon", { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "power4.out" }, ${AT.end});
tl.fromTo("#end-name", { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 0.5, ease: "power3.out" }, ${AT.end + 0.3});
tl.fromTo("#end-ask", { scale: 0.8, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: "power4.out" }, ${AT.end + 0.9});
${tweens.join('\n')}
window.__timelines = window.__timelines || {};
window.__timelines["main"] = tl;
</script>
</body>
</html>
`;
    writeFileSync(join(project, 'index.html'), html);
}

const steps = { record, build };
if (!steps[process.argv[2]]) throw new Error('node scripts/store-video.mjs record|build');
await steps[process.argv[2]]();
