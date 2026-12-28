/**
 * The live map on the Echo Show: the website's map, as far as APL allows.
 *
 * APL has no map component and no scripting, so the screen is built from three things:
 *
 *  - a picture of the map (OpenStreetMap tiles, the routes of the lines shown and their stops),
 *    rendered by the web app for this exact frame and screen size (`/api/alexa/map.jpg`);
 *  - one pill per bus, in the line's colour with the line number, as on the website, placed over
 *    the picture with the same Web Mercator maths;
 *  - a refresh loop. The document sends a `mapTick` UserEvent; the skill answers with commands
 *    that glide every bus from where it was to where it is now over the next five seconds, then
 *    send the next `mapTick`. So the buses keep moving, like on the website, for as long as the
 *    map is on screen (and at most MAX_TICKS).
 *
 * The loop is driven from the responses rather than from `handleTick` because APL runs tick
 * handlers in fast mode, where `SendEvent` is ignored.
 *
 * Buses live in a fixed pool of slots (APL cannot add components to a document already shown):
 * a bus keeps its slot while it is on the map, a new bus takes a free one, a bus that leaves
 * frees it.
 *
 * Each tick carries what the map shows (kind, frame, lines, stop, pool size) in its arguments,
 * and the slot table is kept here in memory by map generation, so the loop does not depend on
 * the session attributes surviving between UserEvents: if the session was renewed, or the server
 * restarted, the next tick rebuilds the map from its arguments and places every bus afresh.
 */
import { es, type Messages } from '../i18n/index.js';
import type { MapFrame, MapVehicle } from '../services/WebApiClient.js';

export const MAP_TOKEN = 'BusSalamancaMap';
export const MAP_TICK = 'mapTick';

/** Time between position updates, and the length of each glide. */
export const TICK_MS = 5000;
/** Ten minutes of live map, then the screen stops asking. */
export const MAX_TICKS = 120;
/** Arrivals in the side panel are refreshed every this many ticks (30 s). */
export const ARRIVALS_EVERY_TICKS = 6;

const MAX_POOL = 80;
const MIN_POOL = 24;
/** A bus that moved further than this between ticks jumps instead of sliding across the city. */
const JUMP_DP = 320;

const PILL_W = 56;
const PILL_H = 28;
const HALO = 44;

/** Same palette and rule as the website (web/app/utils/bus.ts), so a line has one colour everywhere. */
const LINE_COLORS_HEX = ['#3B82F6', '#A855F7', '#22C55E', '#F97316', '#EC4899', '#14B8A6'];

export function lineColor(lineId: string): string {
    const index = parseInt(lineId || '0', 10) % LINE_COLORS_HEX.length;
    return LINE_COLORS_HEX[index] ?? LINE_COLORS_HEX[0]!;
}

/** Lucide "bus", the glyph of the website's bus marker. */
const BUS_GLYPH = [
    'M8 6v6', 'M15 6v6', 'M2 12h19.6',
    'M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3',
    'M9 18h5', 'M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M14 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
];

/** [vehicle id, line, x, y, estimate] — short, it is stored in the session on every tick. */
export type Slot = [string, string, number, number, 0 | 1] | null;

export interface ArrivalRow {
    line: string;
    destination: string;
    /** As the voice says it: "7 min", "unos 7 min", "5 a 9 min", "llegando". */
    when: string;
    /** Clock time it is due, "14:32" (24 h, Salamanca time). */
    clock?: string;
}

/** UserEvent arguments[0] of a tap on the screen; see the skill's TouchHandler. */
export const TOUCH_OPEN_STOP = 'openStop';
export const TOUCH_OPEN_LINE = 'openLine';
export const TOUCH_OPEN_CITY = 'openCity';
export const TOUCH_SAVE_STOP = 'saveStop';

/**
 * The refresh loop runs on its own sequencer: a tap runs its commands on the main one, which
 * would otherwise cancel the pending glide and the next tick, and the buses would freeze.
 */
const LOOP_SEQUENCER = 'mapLoop';

/** What the skill keeps between ticks. */
export interface MapSession {
    /** Size of the slot pool in the document. */
    pool: number;
    kind: 'stop' | 'line' | 'city';
    frame: MapFrame;
    /** Lines whose buses are shown; empty: all. */
    lines: string[];
    slots: Slot[];
    ticks: number;
    /** Identifies this map screen; ticks from a screen already replaced are dropped. */
    gen: string;
    stop?: number;
    /** Rows the side panel has room for (stop view). */
    rows?: number;
}

/** What a tick needs to know about its map, carried in the tick's arguments. */
interface TickConfig {
    k: MapSession['kind'];
    f: [number, number, number, number, number];
    l: string[];
    p: number;
    s?: number;
    r?: number;
}

export function tickConfig(map: MapSession): string {
    const f = map.frame;
    const config: TickConfig = { k: map.kind, f: [f.lat, f.lng, f.zoom, f.width, f.height], l: map.lines, p: map.pool };
    if (map.stop !== undefined) config.s = map.stop;
    if (map.rows !== undefined) config.r = map.rows;
    return JSON.stringify(config);
}

/** The map a tick belongs to, from its arguments, with no slot table (null: unreadable). */
export function mapFromTick(gen: string, raw: unknown): Omit<MapSession, 'slots'> & { slots?: Slot[] } | null {
    try {
        const c = JSON.parse(String(raw)) as TickConfig;
        if (!['stop', 'line', 'city'].includes(c.k) || !Array.isArray(c.f) || c.f.length !== 5 || !c.f.every(Number.isFinite)) return null;
        if (!Number.isInteger(c.p) || c.p < 1 || c.p > MAX_POOL) return null;
        const [lat, lng, zoom, width, height] = c.f;
        return {
            kind: c.k,
            frame: { lat, lng, zoom, width, height },
            lines: Array.isArray(c.l) ? c.l.map(String).slice(0, 40) : [],
            pool: c.p,
            ticks: 0,
            gen,
            ...(Number.isInteger(c.s) ? { stop: c.s } : {}),
            ...(Number.isInteger(c.r) ? { rows: Math.min(6, Math.max(0, c.r!)) } : {}),
        };
    } catch {
        return null;
    }
}

/**
 * Slot tables by map generation, and the latest map per device. In memory: the skill runs as a
 * single container, and a restart only costs one tick that re-places the buses.
 */
const STORE_TTL_MS = TICK_MS * MAX_TICKS + 60_000;
const maps = new Map<string, { map: MapSession; expires: number }>();
const latestByDevice = new Map<string, { gen: string; expires: number }>();

export const mapStore = {
    put(deviceId: string, map: MapSession) {
        const expires = Date.now() + STORE_TTL_MS;
        maps.set(map.gen, { map, expires });
        latestByDevice.set(deviceId, { gen: map.gen, expires });
        const now = Date.now();
        for (const [k, v] of maps) if (v.expires < now) maps.delete(k);
        for (const [k, v] of latestByDevice) if (v.expires < now) latestByDevice.delete(k);
    },
    get(gen: string): MapSession | undefined {
        const entry = maps.get(gen);
        return entry && entry.expires >= Date.now() ? entry.map : undefined;
    },
    /** The map this device shows now, if this server opened it. */
    latest(deviceId: string): string | undefined {
        const entry = latestByDevice.get(deviceId);
        return entry && entry.expires >= Date.now() ? entry.gen : undefined;
    },
    drop(gen: string) {
        maps.delete(gen);
    },
};

export interface Screen {
    /** Whole viewport, dp. */
    width: number;
    height: number;
}

/**
 * The screen in dp, or null when a map would not work there: no APL, a round Echo Spot, or a
 * screen too small to show streets and a list side by side.
 */
export function mapScreen(envelope: any): Screen | null {
    const apl = envelope?.context?.System?.device?.supportedInterfaces?.['Alexa.Presentation.APL'];
    const viewport = envelope?.context?.Viewport;
    if (!apl || !viewport) return null;
    if (viewport.shape === 'ROUND') return null;
    const dpi = Number(viewport.dpi) || 160;
    const width = Math.round(Number(viewport.pixelWidth) * 160 / dpi);
    const height = Math.round(Number(viewport.pixelHeight) * 160 / dpi);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width < 900 || height < 440) return null;
    return { width, height };
}

/** Size of the map in the stop view: the right 60 %, the list on the left. */
export function stopMapSize(screen: Screen): { mapWidth: number; panelWidth: number; height: number } {
    const height = Math.min(screen.height, 1920);
    const mapWidth = Math.min(Math.round(screen.width * 0.6), 1920);
    return { mapWidth, panelWidth: screen.width - mapWidth, height };
}

export function fullMapSize(screen: Screen): { width: number; height: number } {
    return { width: Math.min(screen.width, 1920), height: Math.min(screen.height, 1920) };
}

/** Rows of arrivals that fit in the side panel. */
export function panelRows(height: number): number {
    // Header 190 dp, the two buttons 50 dp, then rows of 58 dp.
    return Math.max(2, Math.min(6, Math.floor((height - 240) / 58)));
}

function translate(x: number, y: number) {
    return [{ translateX: Math.round(x - PILL_W / 2) }, { translateY: Math.round(y - HALO / 2) }];
}

/** Initial slot table: the buses already known, then empty slots for buses still to come. */
export function initialSlots(vehicles: MapVehicle[]): Slot[] {
    const size = Math.min(MAX_POOL, Math.max(MIN_POOL, vehicles.length + 16));
    const slots: Slot[] = vehicles.slice(0, size).map(v => [v.id, v.line, v.x, v.y, v.estimate ? 1 : 0]);
    while (slots.length < size) slots.push(null);
    return slots;
}

function slotOpacity(slot: Slot): number {
    if (!slot) return 0;
    return slot[4] ? 0.55 : 1;
}

/**
 * Moves the slot table to the new positions and returns the APL commands that show it: slide the
 * buses that stayed, place and reveal the new ones, hide the ones that left.
 */
export function updateSlots(previous: Slot[], vehicles: MapVehicle[]): { slots: Slot[]; commands: any[] } {
    const slots: Slot[] = [...previous];
    const commands: any[] = [];
    const where = new Map<string, number>();
    slots.forEach((slot, i) => { if (slot) where.set(slot[0], i); });
    const seen = new Set<string>();
    const arriving: MapVehicle[] = [];

    for (const v of vehicles) {
        if (seen.has(v.id)) continue;
        seen.add(v.id);
        const i = where.get(v.id);
        if (i === undefined) { arriving.push(v); continue; }
        const old = slots[i]!;
        const next: Slot = [v.id, v.line, v.x, v.y, v.estimate ? 1 : 0];
        if (old[1] !== v.line) commands.push(...paintSlot(i, v.line));
        if (old[4] !== next[4]) commands.push({ type: 'SetValue', componentId: `bus${i}`, property: 'opacity', value: slotOpacity(next) });
        const moved = Math.hypot(v.x - old[2], v.y - old[3]);
        if (moved > JUMP_DP) {
            commands.push({ type: 'SetValue', componentId: `bus${i}`, property: 'transform', value: translate(v.x, v.y) });
        } else if (moved >= 0.5) {
            commands.push({
                type: 'AnimateItem',
                componentId: `bus${i}`,
                duration: TICK_MS,
                easing: 'linear',
                value: [{ property: 'transform', from: translate(old[2], old[3]), to: translate(v.x, v.y) }],
            });
        }
        slots[i] = next;
    }

    // Buses that left: hide them and free the slot.
    slots.forEach((slot, i) => {
        if (slot && !seen.has(slot[0])) {
            commands.push({ type: 'SetValue', componentId: `bus${i}`, property: 'opacity', value: 0 });
            slots[i] = null;
        }
    });

    // New buses take free slots — not ones freed just now, whose hide command is in this batch.
    const free = previous.map((slot, i) => (slot === null ? i : -1)).filter(i => i >= 0);
    for (const v of arriving) {
        const i = free.shift();
        if (i === undefined) break; // pool full: the bus shows up when a slot frees
        const next: Slot = [v.id, v.line, v.x, v.y, v.estimate ? 1 : 0];
        commands.push(
            ...paintSlot(i, v.line),
            { type: 'SetValue', componentId: `bus${i}`, property: 'transform', value: translate(v.x, v.y) },
            { type: 'SetValue', componentId: `bus${i}`, property: 'opacity', value: slotOpacity(next) },
        );
        slots[i] = next;
    }

    return { slots, commands };
}

/**
 * Places every bus afresh when the slot table is unknown (the server restarted mid-map): each
 * slot is either painted with a bus or hidden, so nothing stale stays on screen.
 */
export function resetSlots(pool: number, vehicles: MapVehicle[]): { slots: Slot[]; commands: any[] } {
    const slots: Slot[] = [];
    const commands: any[] = [];
    const unique = [...new Map(vehicles.map(v => [v.id, v])).values()];
    for (let i = 0; i < pool; i++) {
        const v = unique[i];
        if (!v) {
            slots.push(null);
            commands.push({ type: 'SetValue', componentId: `bus${i}`, property: 'opacity', value: 0 });
            continue;
        }
        const slot: Slot = [v.id, v.line, v.x, v.y, v.estimate ? 1 : 0];
        slots.push(slot);
        commands.push(
            ...paintSlot(i, v.line),
            { type: 'SetValue', componentId: `bus${i}`, property: 'transform', value: translate(v.x, v.y) },
            { type: 'SetValue', componentId: `bus${i}`, property: 'opacity', value: slotOpacity(slot) },
        );
    }
    return { slots, commands };
}

function paintSlot(i: number, line: string): any[] {
    const colour = lineColor(line);
    return [
        { type: 'SetValue', componentId: `busLabel${i}`, property: 'text', value: line },
        { type: 'SetValue', componentId: `busPill${i}`, property: 'background', value: colour },
        { type: 'SetValue', componentId: `busHalo${i}`, property: 'background', value: colour },
    ];
}

/** Commands that rewrite the side panel's rows with fresh arrivals. */
export function arrivalRowCommands(rows: number, arrivals: ArrivalRow[]): any[] {
    const commands: any[] = [];
    for (let i = 0; i < rows; i++) {
        const a = arrivals[i];
        if (!a) {
            commands.push({ type: 'SetValue', componentId: `arrRow${i}`, property: 'opacity', value: 0 });
            continue;
        }
        commands.push(
            { type: 'SetValue', componentId: `arrLine${i}`, property: 'text', value: a.line },
            { type: 'SetValue', componentId: `arrPill${i}`, property: 'background', value: lineColor(a.line) },
            { type: 'SetValue', componentId: `arrDest${i}`, property: 'text', value: a.destination },
            { type: 'SetValue', componentId: `arrWhen${i}`, property: 'text', value: a.when },
            { type: 'SetValue', componentId: `arrClock${i}`, property: 'text', value: a.clock ?? '' },
            { type: 'SetValue', componentId: `arrTouch${i}`, property: 'line', value: a.line },
            { type: 'SetValue', componentId: `arrRow${i}`, property: 'opacity', value: 1 },
        );
    }
    commands.push({ type: 'SetValue', componentId: 'noArrivals', property: 'opacity', value: arrivals.length ? 0 : 1 });
    return commands;
}

/** Commands for the counter shown on the city and line maps. */
export function countCommands(count: number, t: Messages = es): any[] {
    return [
        { type: 'SetValue', componentId: 'busCount', property: 'text', value: t.screen.count(count) },
        { type: 'SetValue', componentId: 'noBuses', property: 'opacity', value: count ? 0 : 1 },
    ];
}

export function countText(count: number, t: Messages = es): string {
    return t.screen.count(count);
}

/** The ExecuteCommands for one tick: apply the batch, wait out the glide, ask for the next tick. */
export function tickDirective(commands: any[], keepGoing: boolean, map: MapSession, t: Messages = es) {
    const batch: any[] = [{ type: 'Parallel', commands: [...commands, { type: 'Idle', delay: TICK_MS }] }];
    if (keepGoing) batch.push({ type: 'SendEvent', arguments: [MAP_TICK, map.gen, tickConfig(map)] });
    else batch.push({ type: 'SetValue', componentId: 'liveLabel', property: 'text', value: t.screen.paused });
    return {
        type: 'Alexa.Presentation.APL.ExecuteCommands',
        token: MAP_TOKEN,
        commands: [{ type: 'Sequential', sequencer: LOOP_SEQUENCER, commands: batch }],
    };
}

// ---------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------

/** How far Salamanca is ahead of UTC at `date`, in milliseconds: one hour, or two in summer. */
export function salamancaOffset(date = new Date()): number {
    const wall = new Date(date.toLocaleString('en-US', { timeZone: 'Europe/Madrid' }));
    const utc = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
    return wall.getTime() - utc.getTime();
}

/**
 * The time now, with seconds. The device moves it on by itself: APL works the text out again as
 * `utcTime` advances, so nothing is asked to the skill. In Salamanca's time, like the arrival
 * times beside it, wherever the device is.
 */
export function clockText(style: Record<string, unknown> = {}) {
    return {
        type: 'Text', id: 'clock', text: `\${Time.format('HH:mm:ss', utcTime + ${salamancaOffset()})}`,
        fontSize: 20, fontWeight: '700', color: '#FFFFFF', maxLines: 1, ...style,
    };
}

/** A rounded button that sends a UserEvent; the skill answers it like the matching voice request. */
export function touchButton(label: string, args: string[], opts: { background?: string; labelId?: string } = {}) {
    return {
        type: 'TouchWrapper',
        onPress: [{ type: 'SendEvent', arguments: args }],
        item: {
            type: 'Frame',
            background: opts.background ?? 'rgba(255,255,255,0.12)',
            borderRadius: 18,
            item: {
                type: 'Text', ...(opts.labelId ? { id: opts.labelId } : {}), text: label, fontSize: 15, fontWeight: '700', color: '#FFFFFF', maxLines: 1,
                paddingLeft: 14, paddingRight: 14, paddingTop: 8, paddingBottom: 8,
            },
        },
    };
}

function busTemplate() {
    return {
        type: 'Container',
        id: 'bus${index}',
        position: 'absolute',
        left: 0,
        top: 0,
        width: PILL_W,
        height: HALO,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: '${data.o}',
        transform: [{ translateX: '${data.x}' }, { translateY: '${data.y}' }],
        items: [
            {
                type: 'Frame',
                id: 'busHalo${index}',
                position: 'absolute',
                left: (PILL_W - HALO) / 2,
                top: 0,
                width: HALO,
                height: HALO,
                borderRadius: HALO / 2,
                background: '${data.c}',
                opacity: 0.22,
            },
            {
                type: 'Frame',
                id: 'busPill${index}',
                width: PILL_W,
                height: PILL_H,
                borderRadius: PILL_H / 2,
                borderWidth: 2,
                borderColor: '#FFFFFF',
                background: '${data.c}',
                item: {
                    type: 'Container',
                    direction: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    height: '100%',
                    items: [
                        { type: 'VectorGraphic', source: 'busGlyph', width: 14, height: 14, scale: 'best-fit' },
                        {
                            type: 'Text', id: 'busLabel${index}', text: '${data.l}', fontSize: 14, fontWeight: '700',
                            color: '#FFFFFF', paddingLeft: 3, maxLines: 1,
                        },
                    ],
                },
            },
        ],
    };
}

function slotData(slots: Slot[]) {
    return slots.map(slot => {
        if (!slot) return { x: -200, y: -200, o: 0, c: LINE_COLORS_HEX[0], l: '' };
        const [tx, ty] = translate(slot[2], slot[3]);
        return { x: tx!.translateX, y: ty!.translateY, o: slotOpacity(slot), c: lineColor(slot[1]), l: slot[1] };
    });
}

/** The map: picture, buses, attribution. Absolute layout, the size of the picture. */
function mapLayer(imageUrl: string, width: number, height: number, attribution: string) {
    return {
        type: 'Container',
        width,
        height,
        items: [
            { type: 'Image', source: imageUrl, width, height, scale: 'fill', position: 'absolute', left: 0, top: 0 },
            {
                type: 'Container',
                position: 'absolute',
                left: 0,
                top: 0,
                width,
                height,
                data: '${mapData.slots}',
                items: [busTemplate()],
            },
            {
                type: 'Frame',
                position: 'absolute',
                right: 0,
                bottom: 0,
                background: 'rgba(0,0,0,0.55)',
                borderRadius: 4,
                item: { type: 'Text', text: attribution, fontSize: 10, color: '#D1D5DB', paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 },
            },
        ],
    };
}

function baseDocument(body: any, map: MapSession) {
    return {
        type: 'APL',
        version: '2024.3',
        theme: 'dark',
        settings: { idleTimeout: TICK_MS * MAX_TICKS },
        graphics: {
            busGlyph: {
                type: 'AVG',
                version: '1.2',
                width: 24,
                height: 24,
                items: BUS_GLYPH.map(d => ({
                    type: 'path', pathData: d, stroke: '#FFFFFF', strokeWidth: 3,
                    strokeLineCap: 'round', strokeLineJoin: 'round', fill: 'transparent',
                })),
            },
        },
        // First tick. Later ones are chained by the skill's answers (see tickDirective).
        onMount: [{ type: 'SendEvent', sequencer: LOOP_SEQUENCER, arguments: [MAP_TICK, map.gen, tickConfig(map)], delay: TICK_MS }],
        // Not "payload": a lone parameter with that name receives the whole datasources object, so
        // ${payload.map.slots} came out empty and no bus was drawn.
        mainTemplate: { parameters: ['mapData'], items: [body] },
    };
}

/** Stop view: arrivals on the left (as on the website's stop page), live map on the right. */
export function stopMapDirective(opts: {
    screen: Screen;
    stopNumber: number | string;
    stopName: string;
    arrivals: ArrivalRow[];
    imageUrl: string;
    attribution: string;
    /** The map being opened; its slots are drawn, and `rows` is set here. */
    map: MapSession;
    t?: Messages;
}) {
    const { screen: text } = opts.t ?? es;
    const { mapWidth, panelWidth, height } = stopMapSize(opts.screen);
    const rows = panelRows(height);
    opts.map.rows = rows;
    const rowItems = Array.from({ length: rows }, (_, i) => {
        const a = opts.arrivals[i];
        // Tapping a bus opens its line's map. The line is a bound value so the refresh can change it.
        return {
            type: 'TouchWrapper',
            id: `arrTouch${i}`,
            width: '100%',
            bind: [{ name: 'line', value: a?.line ?? '' }],
            onPress: [{ type: 'SendEvent', arguments: [TOUCH_OPEN_LINE, '${line}', String(opts.stopNumber)] }],
            item: {
                type: 'Container',
                id: `arrRow${i}`,
                direction: 'row',
                alignItems: 'center',
                height: 58,
                width: '100%',
                opacity: a ? 1 : 0,
                items: [
                    {
                        type: 'Frame', id: `arrPill${i}`, width: 54, height: 34, borderRadius: 17,
                        background: lineColor(a?.line ?? ''),
                        item: {
                            type: 'Text', id: `arrLine${i}`, text: a?.line ?? '', width: '100%', height: '100%',
                            textAlign: 'center', textAlignVertical: 'center', fontSize: 18, fontWeight: '700', color: '#FFFFFF',
                        },
                    },
                    {
                        type: 'Text', id: `arrDest${i}`, text: a?.destination ?? '', grow: 1, shrink: 1,
                        paddingLeft: 12, paddingRight: 8, fontSize: 16, color: '#D1D5DB', maxLines: 1,
                    },
                    {
                        type: 'Container',
                        alignItems: 'end',
                        items: [
                            {
                                type: 'Text', id: `arrWhen${i}`, text: a?.when ?? '', fontSize: 22, fontWeight: '700',
                                color: '#FFFFFF', textAlign: 'right', maxLines: 1,
                            },
                            {
                                type: 'Text', id: `arrClock${i}`, text: a?.clock ?? '', fontSize: 13,
                                color: '#9CA3AF', textAlign: 'right', maxLines: 1,
                            },
                        ],
                    },
                ],
            },
        };
    });

    const buttons = {
        type: 'Container',
        direction: 'row',
        paddingTop: 8,
        paddingBottom: 6,
        items: [
            touchButton(text.networkMap, [TOUCH_OPEN_CITY, String(opts.stopNumber)]),
            { type: 'Container', width: 10 },
            touchButton(text.save, [TOUCH_SAVE_STOP, String(opts.stopNumber)], { labelId: 'saveLabel' }),
        ],
    };

    // Backgrounds go on Frames: a Container has no background in APL (the authoring tool shows
    // one as empty), so a coloured Container would come out black.
    const panelContent = {
        type: 'Container',
        width: panelWidth,
        height,
        paddingLeft: 22,
        paddingRight: 18,
        paddingTop: 20,
        paddingBottom: 14,
        items: [
            {
                type: 'Container', direction: 'row', alignItems: 'center', width: '100%',
                items: [
                    { type: 'Text', text: text.panelTitle(opts.stopNumber), grow: 1, shrink: 1, fontSize: 14, fontWeight: '700', color: '#9CA3AF', letterSpacing: 1.5, maxLines: 1 },
                    clockText({ paddingLeft: 8 }),
                ],
            },
            { type: 'Text', text: opts.stopName || text.stop(opts.stopNumber), fontSize: 26, fontWeight: '700', color: '#FFFFFF', maxLines: 2, paddingTop: 4 },
            { type: 'Text', text: text.nextBuses, fontSize: 14, color: '#9CA3AF', paddingTop: 14, paddingBottom: 4 },
            ...rowItems,
            {
                type: 'Text', id: 'noArrivals', text: text.noArrivals, fontSize: 16, color: '#9CA3AF',
                opacity: opts.arrivals.length ? 0 : 1, position: 'absolute', top: 140, left: 22,
            },
            { type: 'Container', grow: 1 },
            buttons,
            { type: 'Text', id: 'liveLabel', text: text.liveTap, fontSize: 13, color: '#22C55E', maxLines: 1 },
        ],
    };
    const panel = { type: 'Frame', width: panelWidth, height, background: '#0B1220', item: panelContent };

    const body = {
        type: 'Frame',
        width: '100vw',
        height: '100vh',
        background: '#0B1220',
        item: {
            type: 'Container',
            direction: 'row',
            width: '100%',
            height: '100%',
            items: [panel, mapLayer(opts.imageUrl, mapWidth, height, opts.attribution)],
        },
    };

    return {
        rows,
        directive: {
            type: 'Alexa.Presentation.APL.RenderDocument',
            token: MAP_TOKEN,
            document: baseDocument(body, opts.map),
            datasources: { mapData: { slots: slotData(opts.map.slots) } },
        },
    };
}

/** City or line view: the map fills the screen, a small card says what it shows. */
export function fullMapDirective(opts: {
    screen: Screen;
    title: string;
    subtitle: string;
    count: number;
    imageUrl: string;
    attribution: string;
    map: MapSession;
    /** Buttons under the card: back to a stop, the whole network. */
    actions?: { label: string; args: string[] }[];
    t?: Messages;
}) {
    const t = opts.t ?? es;
    const { width, height } = fullMapSize(opts.screen);
    const actions = (opts.actions ?? []).map(a => touchButton(a.label, a.args));
    const card = {
        type: 'Frame',
        position: 'absolute',
        left: 16,
        top: 16,
        background: 'rgba(11,18,32,0.85)',
        borderRadius: 14,
        item: {
            type: 'Container',
            paddingLeft: 16, paddingRight: 18, paddingTop: 12, paddingBottom: 12,
            items: [
                { type: 'Text', text: opts.title, fontSize: 22, fontWeight: '700', color: '#FFFFFF', maxLines: 1 },
                { type: 'Text', text: opts.subtitle, fontSize: 15, color: '#9CA3AF', maxLines: 1, paddingTop: 2 },
                { type: 'Text', id: 'busCount', text: t.screen.count(opts.count), fontSize: 15, color: '#FFFFFF', paddingTop: 6, maxLines: 1 },
                { type: 'Text', id: 'liveLabel', text: t.screen.live, fontSize: 13, color: '#22C55E', paddingTop: 2, maxLines: 1 },
                ...(actions.length ? [{
                    type: 'Container', direction: 'row', paddingTop: 10,
                    items: actions.flatMap((a, i) => i ? [{ type: 'Container', width: 8 }, a] : [a]),
                }] : []),
            ],
        },
    };
    const clock = {
        type: 'Frame',
        position: 'absolute',
        right: 16,
        top: 16,
        background: 'rgba(11,18,32,0.85)',
        borderRadius: 14,
        item: clockText({ fontSize: 26, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }),
    };
    const empty = {
        type: 'Frame',
        id: 'noBuses',
        position: 'absolute',
        bottom: 28,
        left: Math.round(width / 2 - 230),
        width: 460,
        background: 'rgba(11,18,32,0.85)',
        borderRadius: 14,
        opacity: opts.count ? 0 : 1,
        item: {
            type: 'Text', text: t.screen.noBuses,
            fontSize: 16, color: '#E5E7EB', textAlign: 'center', paddingTop: 10, paddingBottom: 10, paddingLeft: 12, paddingRight: 12,
        },
    };
    const body = {
        type: 'Frame',
        width: '100vw',
        height: '100vh',
        background: '#151515',
        item: {
            type: 'Container',
            width: '100%',
            height: '100%',
            items: [mapLayer(opts.imageUrl, width, height, opts.attribution), card, clock, empty],
        },
    };
    return {
        type: 'Alexa.Presentation.APL.RenderDocument',
        token: MAP_TOKEN,
        document: baseDocument(body, opts.map),
        datasources: { mapData: { slots: slotData(opts.map.slots) } },
    };
}
