/**
 * Draws APL documents as HTML, for pictures of the skill's screens without an Echo Show.
 *
 * It understands only the few components the widget and the map screens use, mapped to flexbox.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = join(root, 'skill-package/dataStorePackages/BusSalamancaWidget');
const doc = JSON.parse(readFileSync(join(pkg, 'documents/document.json'), 'utf8'));
const { widgetDefaults } = JSON.parse(readFileSync(join(pkg, 'datasources/default.json'), 'utf8'));

const bus = (line, minutes, clock, color) => ({ line, minutes, label: `${minutes} min`, clock, color });
// Made-up times, but real stops with lines that call there: these end up in the store pictures.
const rows = [bus('4', 2, '11:27', '#EC4899'), bus('9', 8, '11:33', '#F97316'), bus('1', 14, '11:39', '#A855F7'), bus('3', 21, '11:46', '#F97316')];
const one = { status: 'ok', stopNumber: '28', stopName: 'Calle Gran Vía, 25', arrivals: rows, message: '', updatedLabel: '11:25' };
const other = { status: 'ok', stopNumber: '199', stopName: 'Camino Miranda, 55', arrivals: [bus('9', 5, '11:30', '#F97316'), bus('14', 17, '11:42', '#22C55E')], message: '' };
const quiet = { status: 'no-arrivals', arrivals: [], message: 'Sin autobuses previstos ahora mismo.' };
export const widgetStates = {
    setup: undefined,
    'no-stop': { ...one, status: 'no-stop', stopNumber: '', stopName: '', arrivals: [], stops: [], message: 'Di "Alexa, dile a Bus Salamanca que guarde la parada 199" para ver tu parada aquí.' },
    stop: { ...one, stops: [one] },
    quiet: { ...one, ...quiet, stops: [{ ...one, ...quiet }] },
    two: { ...one, stops: [{ ...one, arrivals: rows.slice(0, 2) }, other] },
    'two-quiet': { ...one, stops: [{ ...one, arrivals: rows.slice(0, 2) }, { ...other, ...quiet }] },
};

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** `${...}` expressions are close enough to JavaScript; reading through nothing gives nothing, as in APL. */
function evaluate(value, scope, colors = {}) {
    if (typeof value !== 'string') return value;
    const run = (code) => {
        const js = code.replace(/@(\w+)/g, (_, n) => JSON.stringify(colors[n])).replace(/\]\./g, ']?.').replace(/(\w)\.(?=[a-zA-Z])/g, '$1?.').replace(/(\w)\[/g, '$1?.[');
        return new Function(...Object.keys(scope), `return (${js})`)(...Object.values(scope));
    };
    const whole = /^\$\{([^{}]*)\}$/.exec(value);
    if (whole) return run(whole[1]);
    return value.replace(/\$\{([^{}]*)\}/g, (_, code) => run(code) ?? '').replace(/^@(\w+)$/, (_, n) => colors[n]);
}

/**
 * Amazon's own components (alexa-layouts), which come without their source: a likeness of the
 * background, the header and the footer, so that the skill's part sits where it does on a device.
 */
const layouts = {
    AlexaBackground: n => ({ type: 'Image', source: n.backgroundImageSource, position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }),
    AlexaHeader: n => ({
        type: 'Container', direction: 'row', alignItems: 'center', justifyContent: 'spaceBetween', paddingLeft: 32, paddingRight: 32, paddingTop: 20, paddingBottom: 14,
        items: [
            { type: 'Container', items: [
                { type: 'Text', text: n.headerTitle, fontSize: 24, fontWeight: '700', color: '#FAFAFA' },
                ...(n.headerSubtitle ? [{ type: 'Text', text: n.headerSubtitle, fontSize: 18, color: '#D1D5DB' }] : []),
            ] },
            { type: 'Image', source: n.headerAttributionImage, width: 48, height: 48, borderRadius: 24 },
        ],
    }),
    AlexaFooter: n => ({ type: 'Text', text: n.hintText, fontSize: 18, fontStyle: 'italic', color: '#D1D5DB', paddingLeft: 32, paddingRight: 32, paddingTop: 12, paddingBottom: 18 }),
};

export function aplHtml(node, scope, doc) {
    // The only condition the skill's screens use; the round Echo Spot is not drawn here.
    if (node.when === '${@viewportProfile == @hubRoundSmall}') return '';
    if (layouts[node.type]) return aplHtml(layouts[node.type](node), scope, doc);
    const colors = doc.resources?.[0].colors;
    const p = key => evaluate(node[key], scope, colors);
    const len = v => (typeof v === 'number' ? `${v}px` : v?.replace('dp', 'px'));
    if (node.bind) scope = { ...scope, ...Object.fromEntries(node.bind.map(b => [b.name, evaluate(b.value, scope, colors)])) };
    if (p('display') === 'none') return '';
    const flex = { end: 'flex-end', start: 'flex-start', spaceBetween: 'space-between' };
    const css = {
        'position': node.position ?? 'relative', 'width': len(node.width), 'height': len(node.height), 'left': len(node.left), 'top': len(node.top), 'right': len(node.right), 'bottom': len(node.bottom),
        'transform': node.transform?.flatMap(t => Object.entries(t).map(([k, v]) => `${k}(${evaluate(v, scope, colors)}px)`)).join(' '),
        'padding': len(node.padding), 'padding-left': len(node.paddingLeft), 'padding-right': len(node.paddingRight), 'padding-top': len(node.paddingTop), 'padding-bottom': len(node.paddingBottom),
        'flex-grow': node.grow ?? 0, 'flex-shrink': node.shrink ?? 0, 'min-width': node.shrink ? 0 : undefined, 'opacity': p('opacity'),
        'border-radius': len(node.borderRadius), 'background-color': p('backgroundColor') ?? p('background'),
        'border': node.borderWidth ? `${len(node.borderWidth)} solid ${node.borderColor}` : undefined,
    };
    // The buses of a map: some sit just outside it, waiting to come in.
    if (node.data) css.overflow = 'hidden';
    let inner = '';
    if (node.type === 'Container' || node.type === 'Sequence') {
        Object.assign(css, { 'display': 'flex', 'flex-direction': node.direction ?? 'column', 'align-items': flex[node.alignItems] ?? node.alignItems, 'justify-content': flex[node.justifyContent] ?? node.justifyContent });
    } else if (node.type === 'Text') {
        Object.assign(css, { 'font-size': len(node.fontSize ?? 40), 'font-style': node.fontStyle, 'font-weight': node.fontWeight, 'color': p('color') ?? '#FAFAFA', 'text-align': node.textAlign, 'line-height': 1.25, 'overflow': 'hidden', 'display': '-webkit-box', '-webkit-box-orient': 'vertical', '-webkit-line-clamp': node.maxLines, 'letter-spacing': len(node.letterSpacing) });
        if (node.textAlignVertical === 'center') Object.assign(css, { 'display': 'flex', 'align-items': 'center', 'justify-content': 'center' });
        inner = esc(p('text'));
    } else if (node.type === 'Image') {
        // Files of the website come from the repo; pictures it draws on demand, from the server.
        const { hostname, pathname } = new URL(node.source);
        const drawn = hostname !== 'bussalamanca.juanman.tech' || pathname.startsWith('/api/');
        const source = drawn ? node.source : pathToFileURL(join(root, 'web/public', pathname));
        Object.assign(css, { 'background-image': `url('${source}')`, 'background-size': 'cover', 'background-position': 'center' });
    } else if (node.type === 'VectorGraphic') {
        const g = doc.graphics[node.source];
        inner = `<svg viewBox="0 0 ${g.width} ${g.height}" width="100%" height="100%" style="display:block">${g.items.map(i => `<path d="${i.pathData}" stroke="${i.stroke}" stroke-width="${i.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`).join('')}</svg>`;
    } else if (!['Frame', 'TouchWrapper'].includes(node.type)) {
        throw new Error(`apl-html cannot draw a ${node.type}`);
    }
    const children = [node.items ?? node.item ?? []].flat();
    const scopes = node.data ? evaluate(node.data, scope).map((data, index) => ({ ...scope, data, index })) : [scope];
    inner += scopes.flatMap(inside => children.map(child => aplHtml(child, inside, doc))).join('');
    const style = Object.entries(css).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}:${v}`).join(';');
    const id = node.id ? ` id="${esc(p('id'))}"` : '';
    return `<div${id} style="${esc(style)}">${inner}</div>`;
}

/** The widget at its real size, 328 x 552. */
export function widgetHtml(content) {
    const body = aplHtml(doc.mainTemplate.items[0], { DS_Stop: content ?? {}, payload: { widgetDefaults } }, doc);
    return `<div style="width:328px;height:552px;overflow:hidden">${body.replaceAll('100vw', '328px').replaceAll('100vh', '552px')}</div>`;
}

/** A screen the skill answered with, laid out for `size` ([width, height] in dp) and drawn `width` px wide. */
export function screenHtml({ document, datasources }, [w, h], width) {
    const [item] = [document.mainTemplate.items ?? document.mainTemplate.item].flat();
    const html = aplHtml(item, { mapData: datasources?.mapData }, document).replaceAll('100vw', `${w}px`).replaceAll('100vh', `${h}px`);
    return `<div style="width:${width}px;height:${width * h / w}px;overflow:hidden"><div style="width:${w}px;height:${h}px;transform:scale(${width / w});transform-origin:0 0">${html}</div></div>`;
}
