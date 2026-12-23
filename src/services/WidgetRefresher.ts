import { BusService } from './BusService.js';
import { DataStoreService } from './DataStoreService.js';
import { IStorageService, WidgetDevice } from './StorageService.js';
import { StopSnapshot } from './WebApiClient.js';
import { sharedWebApi } from './ArrivalsService.js';
import { createHash } from 'crypto';
import { arrivalClock, rowTiming } from '../utils/ArrivalSpeech.js';
import { expandStopName } from '../utils/stopNames.js';
import { lineColor } from '../utils/MapAPL.js';

/**
 * Keeps the Echo Show widget current.
 *
 * A widget never calls the skill: it renders whatever sits in the device's own data store. So
 * "refreshes every 30 seconds" means this loop pushes to every device that has the widget
 * installed, every 30 seconds.
 *
 * Two things that would otherwise go wrong are handled here:
 *
 * - SIRI is a third-party service and the only source of arrival times. Polling it once per
 *   device would multiply load by the number of installs, so a tick fetches each *distinct stop*
 *   once and shares the answer between everyone watching that stop. The fetch goes through the
 *   web app's arrivals route (WEB_API_URL, else the public site), which already coalesces callers
 *   per stop and applies the arrival model, so the widget shows the minutes the web and the skill
 *   say, and everyone shares one SIRI call. SIRI directly is only the fallback.
 * - Buses do not run all night, and pushing "no arrivals" every 30 seconds until 6am spends
 *   SIRI calls and device wake-ups on nothing. Outside service hours the loop only serves
 *   devices still waiting for their first content (just installed, or a stop just saved).
 */

export const WIDGET_NAMESPACE = 'BusSalamanca';
export const WIDGET_KEY = 'stop';
export const WIDGET_PACKAGE_ID = 'BusSalamancaWidget';

/** Arrival times age out fast; a payload Alexa could not deliver within a tick is worthless. */
const DELIVERY_DEADLINE_MS = 2 * 60 * 1000;

const MAX_DEVICES_PER_COMMAND = 20;
const MAX_ARRIVALS_SHOWN = 4;
/** With two stops on the widget, each gets fewer rows: the medium widget is small. */
const MAX_ARRIVALS_PER_STOP = 2;
/** The saved stop and the newest other favourite. */
export const MAX_WIDGET_STOPS = 2;

/** Below this the widget document (document.json) highlights a bus as about to arrive. */
const WIDGET_SOON_MINUTES = 3;

export type WidgetStatus = 'ok' | 'no-stop' | 'no-arrivals' | 'unavailable' | 'error';

export interface WidgetArrival {
    line: string;
    minutes: number;
    label: string;
    /** Clock time it is due, "14:32" (24 h, Salamanca time); "sin confirmar" or empty for a doubtful or lost bus. */
    clock: string;
    /** The line's colour on the website and the live map. */
    color: string;
}

/** One stop on the widget. */
export interface WidgetStop {
    status: WidgetStatus;
    stopNumber: string;
    stopName: string;
    arrivals: WidgetArrival[];
    message: string;
}

/**
 * The top-level stop fields are the first stop, as before favourites existed, so a widget package
 * already installed keeps rendering; `stops` carries every stop for the newer document.
 */
export interface WidgetContent extends Record<string, unknown> {
    status: WidgetStatus;
    stopNumber: string;
    stopName: string;
    arrivals: WidgetArrival[];
    message: string;
    stops: WidgetStop[];
    /** "23:41" in Salamanca time — the widget has no way to format a timestamp itself. */
    updatedLabel: string;
    updatedAt: string;
}

interface ActiveHours {
    from: number;
    to: number;
}

function parseActiveHours(raw: string | undefined): ActiveHours {
    const match = /^(\d{1,2})-(\d{1,2})$/.exec((raw || '').trim());
    if (!match) return { from: 6, to: 24 };
    return { from: Number(match[1]), to: Number(match[2]) };
}

/** Current hour in Salamanca, which is what the timetable is in. */
function madridHour(): number {
    return Number(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Madrid',
        hour: '2-digit',
        hour12: false,
    }).format(new Date()));
}

function madridTimeLabel(): string {
    return new Intl.DateTimeFormat('es-ES', {
        timeZone: 'Europe/Madrid',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date());
}

export class WidgetRefresher {
    private readonly busService = new BusService();
    /** The web app's API (WEB_API_URL, else the public site): the minutes the web and the skill say. */
    private readonly webApi = sharedWebApi;
    private readonly intervalMs: number;
    private readonly activeHours: ActiveHours;
    private timer?: NodeJS.Timeout;
    private ticking = false;

    constructor(
        private readonly storage: IStorageService,
        private readonly dataStore: DataStoreService,
    ) {
        this.intervalMs = Number(process.env.WIDGET_REFRESH_MS) || 30_000;
        this.activeHours = parseActiveHours(process.env.WIDGET_ACTIVE_HOURS);
    }

    public start(): void {
        if (!this.dataStore.isConfigured) {
            console.log('[widget] ALEXA_CLIENT_ID / ALEXA_CLIENT_SECRET not set → widget refresh disabled');
            return;
        }
        const source = this.webApi.isConfigured ? 'web API (shared cache)' : 'SIRI directly';
        console.log(`[widget] refreshing every ${this.intervalMs / 1000}s between ${this.activeHours.from}:00 and ${this.activeHours.to}:00 Europe/Madrid, arrivals from ${source}`);
        this.timer = setInterval(() => { void this.tick(); }, this.intervalMs);
        this.timer.unref();
        void this.tick();
    }

    public stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
    }

    private isWithinServiceHours(): boolean {
        const hour = madridHour();
        const { from, to } = this.activeHours;
        // A window like 6-24 is a plain range; one like 22-2 wraps past midnight.
        return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
    }

    /** One refresh pass. Never runs concurrently with itself: a slow SIRI must not stack ticks. */
    public async tick(): Promise<void> {
        if (this.ticking) return;
        this.ticking = true;
        try {
            const inService = this.isWithinServiceHours();
            const registered = (await this.storage.getWidgetDevices()).filter(d => inService || !d.lastPushHash);
            if (registered.length === 0) return;
            const devices = await Promise.all(registered.map(async d => ({ ...d, stops: await this.stopsFor(d) })));

            const stopInfo = await this.fetchDistinctStops(devices);
            await this.pushToDevices(devices, stopInfo);
        } catch (error) {
            console.error('[widget] refresh failed', error);
        } finally {
            this.ticking = false;
        }
    }

    /** The stops a device shows: the saved one first, then the newest other favourite. */
    private async stopsFor(device: WidgetDevice): Promise<number[]> {
        const favourites = await this.storage.getFavorites(device.userId).catch(() => [] as number[]);
        const all = typeof device.stopNumber === 'number' ? [device.stopNumber, ...favourites] : favourites;
        return [...new Set(all)].slice(0, MAX_WIDGET_STOPS);
    }

    /** One lookup per distinct stop, however many devices are watching it. */
    private async fetchDistinctStops(devices: (WidgetDevice & { stops: number[] })[]): Promise<Map<number, StopSnapshot | null>> {
        const stops = [...new Set(devices.flatMap(d => d.stops))];
        const results = new Map<number, StopSnapshot | null>();

        await Promise.all(stops.map(async (stop) => {
            results.set(stop, await this.fetchStop(stop));
        }));

        return results;
    }

    /**
     * Prefers the web app's arrivals route, which shares one SIRI call per stop with the site and
     * gives the arrival model's minutes. Falls back to calling SIRI directly, so the widget keeps
     * working when the web container is down.
     */
    private async fetchStop(stop: number): Promise<StopSnapshot | null> {
        if (this.webApi.isConfigured) {
            try {
                return await this.webApi.getSnapshot(stop);
            } catch (error) {
                console.warn(`[widget] web API lookup failed for stop ${stop}, falling back to SIRI`, error);
            }
        }

        try {
            const info = await this.busService.getStopInfo(stop);
            // BusService answers with a plain string when it has nothing for the stop.
            if (typeof info === 'string' || !info) return { address: '', arrivals: [] };
            return {
                address: info.stopData.address || '',
                arrivals: info.arrivalData.map(a => ({ line: String(a.line), minutes: a.minutesRemaining })),
            };
        } catch (error) {
            console.error(`[widget] SIRI lookup failed for stop ${stop}`, error);
            return null;
        }
    }

    private async pushToDevices(devices: (WidgetDevice & { stops: number[] })[], stopInfo: Map<number, StopSnapshot | null>): Promise<void> {
        // Devices showing identical content can travel in one command, so group by payload.
        const batches = new Map<string, { content: WidgetContent; deviceIds: string[] }>();

        for (const device of devices) {
            const content = widgetContent(device.stops, stopInfo);
            const hash = hashContent(content);
            // Skip a device whose visible content has not moved since the last push.
            if (device.lastPushHash === hash) continue;

            const batch = batches.get(hash) ?? { content, deviceIds: [] };
            batch.deviceIds.push(device.deviceId);
            batches.set(hash, batch);
        }

        if (batches.size === 0) return;

        const deadline = new Date(Date.now() + DELIVERY_DEADLINE_MS);
        let pushed = 0;

        for (const [hash, batch] of batches) {
            for (let i = 0; i < batch.deviceIds.length; i += MAX_DEVICES_PER_COMMAND) {
                const chunk = batch.deviceIds.slice(i, i + MAX_DEVICES_PER_COMMAND);
                const result = await this.dataStore.putObject(
                    chunk,
                    { namespace: WIDGET_NAMESPACE, key: WIDGET_KEY, content: batch.content },
                    deadline,
                );

                if (!result.ok) {
                    console.error(`[widget] push failed for ${chunk.length} device(s): ${result.error}`);
                    continue;
                }

                // Only remember the hash for devices that took it, so a failed push retries.
                await Promise.all(result.delivered.map(id => this.storage.setWidgetPushHash(id, hash)));
                // A device Alexa calls permanently unavailable is never coming back.
                await Promise.all(result.permanentlyUnavailable.map(id => {
                    console.log(`[widget] dropping permanently unavailable device ${id}`);
                    return this.storage.removeWidgetDevice(id, WIDGET_PACKAGE_ID);
                }));
                pushed += result.delivered.length;
            }
        }

        if (pushed > 0) console.log(`[widget] pushed to ${pushed} device(s)`);
    }
}

const NO_STOP_MESSAGE = 'Di "Alexa, dile a Bus Salamanca que guarde la parada 199" para ver tu parada aquí.';
const UNAVAILABLE_MESSAGE = 'No se puede consultar el estado de los autobuses ahora mismo.';

/** One stop's block, from its snapshot (null: every source failed). */
export function widgetStop(stopNumber: number, snapshot: StopSnapshot | null | undefined, maxArrivals: number, now = Date.now()): WidgetStop {
    const base = { stopNumber: String(stopNumber), stopName: '', arrivals: [] as WidgetArrival[] };
    // null means every source failed, so Salamanca de Transportes cannot be reached. Showing
    // "no buses due" on a screen someone glances at on their way out would be a lie.
    // The web API also answers with an empty snapshot both when a stop is quiet and when SIRI is
    // down; a healthy service still names the stop, so a nameless empty answer is an outage.
    if (!snapshot || (!snapshot.arrivals.length && !snapshot.address)) {
        return { ...base, status: 'unavailable', message: UNAVAILABLE_MESSAGE };
    }
    const arrivals = snapshot.arrivals.slice(0, maxArrivals).map(a => {
        const row = { line: a.line, minutes: a.minutes, color: lineColor(a.line) };
        if (a.status === 'doubtful' || a.status === 'lost') {
            const { when, clock } = rowTiming({ ...a, minutesRemaining: a.minutes }, now);
            // The widget paints anything under WIDGET_SOON_MINUTES as about to arrive, which an
            // unconfirmed bus is not. Its document reads `minutes` for that colour only.
            return { ...row, minutes: Math.max(a.minutes, WIDGET_SOON_MINUTES), label: when, clock };
        }
        return { ...row, label: a.minutes < 2 ? '<1 min' : `${a.minutes} min`, clock: arrivalClock(a.minutes, now) };
    });
    return {
        ...base,
        status: arrivals.length ? 'ok' : 'no-arrivals',
        stopName: expandStopName(snapshot.address),
        arrivals,
        message: arrivals.length ? '' : 'Sin autobuses previstos ahora mismo.',
    };
}

/** Exactly the fields the widget document binds to, for the stops a device shows. */
export function widgetContent(stops: number[], stopInfo: Map<number, StopSnapshot | null>, now = Date.now()): WidgetContent {
    const updatedAt = new Date(now).toISOString();
    const updatedLabel = madridTimeLabel();
    if (!stops.length) {
        return {
            status: 'no-stop', stopNumber: '', stopName: '', arrivals: [], message: NO_STOP_MESSAGE,
            stops: [], updatedLabel, updatedAt,
        };
    }
    const perStop = stops.length > 1 ? MAX_ARRIVALS_PER_STOP : MAX_ARRIVALS_SHOWN;
    const blocks = stops.map(stop => widgetStop(stop, stopInfo.get(stop), perStop, now));
    // The first stop also fills the old top-level fields, with its full list of arrivals.
    const first = stops.length > 1 ? widgetStop(stops[0]!, stopInfo.get(stops[0]!), MAX_ARRIVALS_SHOWN, now) : blocks[0]!;
    return { ...first, stops: blocks, updatedLabel, updatedAt };
}

/**
 * Hash of everything the widget actually shows. The timestamps are deliberately excluded:
 * including them would make every payload unique and defeat the point of skipping unchanged
 * pushes. The label a device ends up showing is therefore the time its content last changed,
 * which is the useful reading of "updated" anyway.
 */
function hashContent(content: WidgetContent): string {
    const { updatedAt, updatedLabel, ...visible } = content;
    return createHash('sha1').update(JSON.stringify(visible)).digest('hex');
}
