/**
 * Draws the widget's document.json as HTML and takes screenshots with Chrome:
 *
 *     node scripts/preview-widget.mjs [output directory]
 *
 * It understands only the few APL components the widget uses, mapped to flexbox. Good for looking
 * at the layout and for the gallery picture; it is not an Echo Show. CHROME sets the browser.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = join(root, 'skill-package/dataStorePackages/BusSalamancaWidget');
const doc = JSON.parse(readFileSync(join(pkg, 'documents/document.json'), 'utf8'));
const { widgetDefaults } = JSON.parse(readFileSync(join(pkg, 'datasources/default.json'), 'utf8'));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), 'widget-')));
mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const bus = (line, minutes, clock, color) => ({ line, minutes, label: `${minutes} min`, clock, color });
const rows = [bus('4', 2, '11:27', '#EC4899'), bus('9', 8, '11:33', '#F97316'), bus('1', 14, '11:39', '#A855F7'), bus('11', 21, '11:46', '#14B8A6')];
const one = { status: 'ok', stopNumber: '199', stopName: 'Camino Miranda, 55', arrivals: rows, message: '', updatedLabel: '11:25' };
const other = { status: 'ok', stopNumber: '41', stopName: 'Avenida Mirat, 43', arrivals: rows.slice(1, 3), message: '' };
const quiet = { status: 'no-arrivals', arrivals: [], message: 'Sin autobuses previstos ahora mismo.' };
const states = {
    setup: undefined,
    'no-stop': { ...one, status: 'no-stop', stopNumber: '', stopName: '', arrivals: [], stops: [], message: 'Di "Alexa, dile a Bus Salamanca que guarde la parada 199" para ver tu parada aquí.' },
    stop: { ...one, stops: [one] },
    quiet: { ...one, ...quiet, stops: [{ ...one, ...quiet }] },
    two: { ...one, stops: [{ ...one, arrivals: rows.slice(0, 2) }, other] },
    'two-quiet': { ...one, stops: [{ ...one, arrivals: rows.slice(0, 2) }, { ...other, ...quiet }] },
};

const colors = doc.resources[0].colors;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** `${...}` expressions are close enough to JavaScript; reading through nothing gives nothing, as in APL. */
function evaluate(value, scope) {
    if (typeof value !== 'string') return value;
    const run = (code) => {
        const js = code.replace(/@(\w+)/g, (_, n) => JSON.stringify(colors[n])).replace(/\]\./g, ']?.').replace(/(\w)\.(?=[a-zA-Z])/g, '$1?.').replace(/(\w)\[/g, '$1?.[');
        return new Function(...Object.keys(scope), `return (${js})`)(...Object.values(scope));
    };
    const whole = /^\$\{([^{}]*)\}$/.exec(value);
    if (whole) return run(whole[1]);
    return value.replace(/\$\{([^{}]*)\}/g, (_, code) => run(code) ?? '').replace(/^@(\w+)$/, (_, n) => colors[n]);
}

function html(node, scope, parent) {
    const p = key => evaluate(node[key], scope);
    const len = v => (typeof v === 'number' ? `${v}px` : v?.replace('dp', 'px'));
    if (node.bind) scope = { ...scope, ...Object.fromEntries(node.bind.map(b => [b.name, evaluate(b.value, scope)])) };
    if (p('display') === 'none') return '';
    const flex = { end: 'flex-end', start: 'flex-start', spaceBetween: 'space-between' };
    const css = {
        'position': node.position ?? 'relative', 'width': len(node.width), 'height': len(node.height), 'left': len(node.left), 'top': len(node.top),
        'padding': len(node.padding), 'padding-left': len(node.paddingLeft), 'padding-right': len(node.paddingRight), 'padding-top': len(node.paddingTop), 'padding-bottom': len(node.paddingBottom),
        'flex-grow': node.grow ?? 0, 'flex-shrink': node.shrink ?? 0, 'min-width': node.shrink ? 0 : undefined, 'opacity': p('opacity'),
        'border-radius': len(node.borderRadius), 'background-color': p('backgroundColor'),
        'border': node.borderWidth ? `${len(node.borderWidth)} solid ${node.borderColor}` : undefined,
    };
    let inner = '';
    if (node.type === 'Container') {
        Object.assign(css, { 'display': 'flex', 'flex-direction': node.direction ?? 'column', 'align-items': flex[node.alignItems] ?? node.alignItems, 'justify-content': flex[node.justifyContent] ?? node.justifyContent });
    } else if (node.type === 'Text') {
        Object.assign(css, { 'font-size': len(node.fontSize), 'font-weight': node.fontWeight, 'color': p('color'), 'text-align': node.textAlign, 'line-height': 1.25, 'overflow': 'hidden', 'display': '-webkit-box', '-webkit-box-orient': 'vertical', '-webkit-line-clamp': node.maxLines });
        inner = esc(p('text'));
    } else if (node.type === 'Image') {
        const file = join(root, 'web/public', new URL(node.source).pathname);
        Object.assign(css, { 'background-image': `url('${pathToFileURL(file)}')`, 'background-size': 'cover', 'background-position': 'center' });
    } else if (node.type === 'VectorGraphic') {
        const g = doc.graphics[node.source];
        inner = `<svg viewBox="0 0 ${g.width} ${g.height}" width="100%" height="100%" style="display:block">${g.items.map(i => `<path d="${i.pathData}" stroke="${i.stroke}" stroke-width="${i.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`).join('')}</svg>`;
    } else if (!['Frame', 'TouchWrapper'].includes(node.type)) {
        throw new Error(`preview-widget cannot draw a ${node.type}`);
    }
    inner += [node.items ?? node.item ?? []].flat().map(child => html(child, scope, node)).join('');
    const style = Object.entries(css).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}:${v}`).join(';');
    return `<div style="${esc(style)}">${inner}</div>`;
}

for (const [name, content] of Object.entries(states)) {
    const body = html(doc.mainTemplate.items[0], { DS_Stop: content ?? {}, payload: { widgetDefaults } });
    // Headless Chrome has a minimum window width, so the widget sits in a corner of a larger page.
    const page = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font-family:"Amazon Ember","Segoe UI",sans-serif}#w{width:328px;height:552px;overflow:hidden}</style><div id="w">${body.replaceAll('100vw', '328px').replaceAll('100vh', '552px')}</div>`;
    writeFileSync(join(out, `${name}.html`), page);
    execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=600,700', `--screenshot=${join(out, `${name}.png`)}`, pathToFileURL(join(out, `${name}.html`)).href], { stdio: 'ignore' });
}
console.log(out);
