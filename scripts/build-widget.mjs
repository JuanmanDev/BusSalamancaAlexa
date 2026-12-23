/**
 * Writes the Echo Show widget's APL document. Run it after editing:
 *
 *     node scripts/build-widget.mjs
 *
 * The document is generated because it cannot use `data` or `when`: a widget evaluates both once,
 * when first drawn with its default data, so rows built that way would never see the pushed
 * content. Every row is therefore written out and shown or hidden with `display`.
 */
import { writeFileSync } from 'node:fs';

const MAP_URL = 'https://bussalamanca.juanman.tech/widget-map.jpg';

/** Lucide "bus", as on the website and the live map. */
const BUS = [
    'M8 6v6', 'M15 6v6', 'M2 12h19.6',
    'M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3',
    'M9 18h5', 'M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M14 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
];
const CHEVRON = ['M9 6l6 6l-6 6'];

const icon = (paths, strokeWidth) => ({
    type: 'AVG', version: '1.2', width: 24, height: 24,
    items: paths.map(pathData => ({
        type: 'path', pathData, stroke: '#FFFFFF', strokeWidth, strokeLineCap: 'round', strokeLineJoin: 'round', fill: 'transparent',
    })),
});

const text = (value, fontSize, extra = {}) => ({ type: 'Text', text: value, fontSize: `${fontSize}dp`, color: '@colorText', maxLines: 1, ...extra });
const dim = (value, fontSize, extra = {}) => text(value, fontSize, { color: '@colorTextDim', ...extra });
const glyph = (source, size) => ({ type: 'VectorGraphic', source, width: `${size}dp`, height: `${size}dp`, scale: 'best-fit' });
const show = condition => `\${${condition} ? 'normal' : 'none'}`;
const layer = { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' };

/** A tap opens the skill as a normal session (voice and full screen), at `stop` if there is one. */
const open = (stop, item, extra = {}) => ({
    type: 'TouchWrapper',
    width: '100%',
    ...extra,
    onPress: [{ type: 'SendEvent', arguments: ['widgetOpen', stop], flags: { interactionMode: 'STANDARD' } }],
    item,
});

const centred = (item, extra = {}) => ({
    type: 'Container', width: '100%', height: '100%', justifyContent: 'center', alignItems: 'center', ...extra, items: [item].flat(),
});

/** The bus on a blue tile. */
const badge = (size, extra = {}) => ({
    type: 'Frame', width: `${size}dp`, height: `${size}dp`, borderRadius: `${Math.round(size * 0.28)}dp`, backgroundColor: '@colorBrand',
    ...extra,
    item: centred(glyph('busGlyph', Math.round(size * 0.62))),
});

/** One bus: line pill, clock time, minutes. `list` is the data path of its arrivals. */
function busRow(list, i, s) {
    const has = `${list}.length > ${i}`;
    const get = field => `\${${has} && ${list}[${i}].${field} ? ${list}[${i}].${field} : ''}`;
    return {
        type: 'Container', width: '100%', paddingBottom: `${s.gap}dp`, display: show(has),
        item: {
            type: 'Frame', width: '100%', height: `${s.height}dp`, borderRadius: '12dp', backgroundColor: '@colorCard',
            item: {
                type: 'Container', direction: 'row', alignItems: 'center', width: '100%', height: '100%', paddingLeft: '8dp', paddingRight: '12dp',
                items: [
                    {
                        type: 'Frame', width: `${s.pill}dp`, height: `${s.height - 16}dp`, borderRadius: '10dp',
                        // Servers before the colours existed do not send one.
                        backgroundColor: `\${${has} && ${list}[${i}].color ? ${list}[${i}].color : @colorBrand}`,
                        item: centred(text(get('line'), s.line, { fontWeight: '700', textAlign: 'center' })),
                    },
                    dim(get('clock'), s.clock, { paddingLeft: '10dp' }),
                    text(get('label'), s.label, {
                        grow: 1, shrink: 1, textAlign: 'right', fontWeight: '700',
                        color: `\${${has} && ${list}[${i}].minutes < 3 ? @colorSoon : @colorText}`,
                    }),
                ],
            },
        },
    };
}

const button = (label, stop) => open(stop, {
    type: 'Frame', width: '100%', height: '48dp', borderRadius: '24dp', backgroundColor: '@colorBrand',
    item: centred([text(label, 17, { fontWeight: '700', paddingRight: '6dp' }), glyph('chevronGlyph', 18)], { direction: 'row' }),
});

/** OpenStreetMap's licence asks for the credit wherever its map is shown. */
const footer = {
    type: 'Container', direction: 'row', width: '100%', justifyContent: 'spaceBetween', paddingTop: '8dp',
    items: [
        dim('© OpenStreetMap', 11),
        dim("${w.updatedLabel != '' ? 'Actualizado ' + w.updatedLabel : ''}", 12, { textAlign: 'right' }),
    ],
};

const view = (condition, items) => ({ type: 'Container', ...layer, padding: '14dp', display: show(condition), items });

const SETUP = "w.stopNumber == '' && !(w.stops && w.stops.length > 1)";
const TWO = 'w.stops && w.stops.length > 1';

const single = {
    ...view('', [
        {
            type: 'Container', direction: 'row', alignItems: 'center', width: '100%', paddingBottom: '12dp',
            items: [
                badge(46),
                {
                    type: 'Container', grow: 1, shrink: 1, paddingLeft: '12dp',
                    items: [
                        text("${'Parada ' + w.stopNumber}", 24, { fontWeight: '700' }),
                        dim('${w.stopName}', 15, { display: show("w.stopName != ''") }),
                    ],
                },
            ],
        },
        {
            type: 'Container', width: '100%', grow: 1, shrink: 1, display: show('w.arrivals.length > 0'),
            items: [0, 1, 2, 3].map(i => busRow('w.arrivals', i, { height: 60, gap: 8, pill: 54, line: 22, clock: 15, label: 26 })),
        },
        {
            type: 'Container', width: '100%', grow: 1, justifyContent: 'center', display: show('w.arrivals.length == 0'),
            item: text('${w.message}', 20, { textAlign: 'center', maxLines: 5 }),
        },
        button('Ver en el mapa', '${w.stopNumber}'),
        footer,
    ]),
    display: `\${w.stopNumber == '' || (${TWO}) ? 'none' : 'normal'}`,
};

const stopBlock = (i) => {
    const has = `w.stops && w.stops.length > ${i}`;
    const get = field => `\${${has} ? w.stops[${i}].${field} : ''}`;
    return open(get('stopNumber'), {
        type: 'Container', width: '100%',
        items: [
            {
                type: 'Container', direction: 'row', alignItems: 'center', width: '100%', paddingBottom: '8dp',
                items: [
                    badge(30),
                    text(get('stopNumber'), 18, { fontWeight: '700', paddingLeft: '8dp' }),
                    dim(get('stopName'), 15, { grow: 1, shrink: 1, paddingLeft: '8dp' }),
                    glyph('chevronGlyph', 16),
                ],
            },
            ...[0, 1].map(j => busRow(`w.stops[${i}].arrivals`, j, { height: 50, gap: 6, pill: 46, line: 18, clock: 14, label: 22 })),
            text(get('message'), 15, {
                maxLines: 2, paddingBottom: '8dp', display: show(`${has} && w.stops[${i}].arrivals.length == 0`),
            }),
        ],
    }, { paddingBottom: '10dp' });
};

const two = view(TWO, [
    stopBlock(0),
    stopBlock(1),
    { type: 'Container', grow: 1 },
    button('Abrir Bus Salamanca', '${w.stopNumber}'),
    footer,
]);

const setup = view(SETUP, [
    {
        type: 'Container', width: '100%', grow: 1, alignItems: 'center', justifyContent: 'center',
        items: [badge(92, { borderWidth: '3dp', borderColor: '#FFFFFF' })],
    },
    {
        type: 'Frame', width: '100%', borderRadius: '16dp', backgroundColor: '@colorPanel',
        item: {
            type: 'Container', width: '100%', padding: '14dp',
            items: [
                text('Bus Salamanca', 24, { fontWeight: '700', textAlign: 'center', paddingBottom: '4dp' }),
                text('${w.message}', 16, { textAlign: 'center', maxLines: 4, paddingBottom: '12dp' }),
                button('Abrir Bus Salamanca', ''),
                footer,
            ],
        },
    },
]);

const document = {
    type: 'APL',
    version: '2024.3',
    extensions: [{ name: 'DataStore', uri: 'alexaext:datastore:10' }],
    settings: {
        DataStore: {
            dataBindings: [{ namespace: 'BusSalamanca', key: 'stop', dataBindingName: 'DS_Stop', dataType: 'OBJECT' }],
        },
    },
    theme: 'dark',
    graphics: { busGlyph: icon(BUS, 2), chevronGlyph: icon(CHEVRON, 3) },
    resources: [{
        colors: {
            colorBrand: '#2563eb',
            colorBackground: '#0f172a',
            colorCard: '#1e293b',
            colorPanel: '#0f172ae6',
            colorText: '#f8fafc',
            colorTextDim: '#b6c2d2',
            colorSoon: '#4ade80',
        },
    }],
    mainTemplate: {
        parameters: ['payload'],
        items: [{
            type: 'Frame',
            width: '100vw',
            height: '100vh',
            backgroundColor: '@colorBackground',
            bind: [{
                comment: 'The data store wins once the skill has pushed to this device; until then the data source defaults render, so a freshly installed widget is never blank.',
                name: 'w',
                value: '${DS_Stop.status ? DS_Stop : payload.widgetDefaults}',
            }],
            item: {
                type: 'Container',
                width: '100%',
                height: '100%',
                items: [
                    // The map: clear while there is no stop, a faint backdrop behind the arrivals. If the
                    // picture does not load, the plain background stays.
                    { type: 'Image', source: MAP_URL, scale: 'best-fill', align: 'center', opacity: `\${${SETUP} ? 1 : 0.28}`, ...layer },
                    single,
                    two,
                    setup,
                ],
            },
        }],
    },
};

writeFileSync(
    new URL('../skill-package/dataStorePackages/BusSalamancaWidget/documents/document.json', import.meta.url),
    JSON.stringify(document, null, 2) + '\n',
);
