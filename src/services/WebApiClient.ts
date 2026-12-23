/**
 * Reads bus data from the Nuxt web app's API instead of calling SIRI directly.
 *
 * Everything that watches a stop — every open stop page, the Echo Show widget, the MCP server —
 * goes through the same route, which coalesces callers per stop, so one SIRI call serves all of
 * them. Callers here also inherit what that route adds: interpolation of buses that briefly drop
 * out of the SIRI feed, and a fallback to the last good answer when SIRI fails.
 *
 * Set WEB_API_URL to reach it. On the Oracle host both containers share the `traefik-public`
 * network, so `http://bussalamancaalexa-web:3000` skips the public hostname and TLS entirely. Use
 * the container name: other projects on that shared network also have a service called `web`.
 */

/** The widget tolerates a slow answer badly: a tick is 30s and the next one is close behind. */
const REQUEST_TIMEOUT_MS = 4000;

/** Stops and lines change about never, and the web routes cache them for an hour anyway. */
const REFERENCE_TTL_MS = 60 * 60 * 1000;

/** What the widget needs about a stop, whichever source produced it. */
export interface StopSnapshot {
    address: string;
    /** `line` stays a string: not every line reference is a number. */
    arrivals: ({ line: string; minutes: number } & Partial<Pick<StopArrival, 'minutesLow' | 'minutesHigh' | 'approximate' | 'status'>>)[];
}

/** doubtful: the official time cannot be true; lost: dropped from the official list, may not come. */
export type ArrivalStatus = 'ok' | 'doubtful' | 'lost';

export interface BusStop {
    id: string;
    name: string;
    latitude?: number;
    longitude?: number;
    lines: string[];
}

export interface BusLineDirection {
    id: string;
    name: string;
    stops: { id: string; order: number }[];
}

export interface BusLine {
    id: string;
    name: string;
    destination?: string;
    directions?: BusLineDirection[];
}

export interface StopArrival {
    lineId: string;
    lineName: string;
    destination: string;
    /** From the web's arrival model: SIRI corrected with observed history (or SIRI as is). */
    minutesRemaining: number;
    /** A range when the model is not sure to the minute; both null otherwise. */
    minutesLow: number | null;
    minutesHigh: number | null;
    /** Say it as approximate. */
    approximate: boolean;
    /** Streets the city has closed today along this line's route: the bus may be diverted. */
    closures: string[];
    expectedArrivalTime: string;
    isEstimate: boolean;
    /** Not 'ok': the minutes are our own estimate from the bus's position. */
    status: ArrivalStatus;
    /** About how far the bus is; only for doubtful and lost. */
    distanceMeters: number | null;
    /** About how far any bus is, along its route; null when the feed does not say, or said it too long ago. */
    metersAway: number | null;
}

/** A bus placed on an Echo Show map picture, in dp from its top-left corner. */
export interface MapVehicle {
    id: string;
    line: string;
    x: number;
    y: number;
    /** Placed from a timetable estimate rather than a GPS fix. */
    estimate: boolean;
}

export interface MapFrame {
    lat: number;
    lng: number;
    zoom: number;
    width: number;
    height: number;
}

/** What `/api/alexa/map` answers: the frame, the picture and the buses already on it. */
export interface MapScene {
    frame: MapFrame;
    /** Lines shown; empty means every line. */
    lines: string[];
    stop?: { id: string; name: string; x: number; y: number; lines: string[] };
    /** Path of the picture on the website (relative). */
    image: string;
    vehicles: MapVehicle[];
    attribution: string;
}

/** A stop near a street, from `/api/bus/places`. */
export interface NearStop {
    id: string;
    name: string;
    meters: number;
    lines: string[];
}

/** What `/api/bus/places` answers: stops named after the street, then streets with their nearest stops. */
export interface PlaceSearch {
    stops: { id: string; name: string; lines: string[]; score: number }[];
    places: { name: string; kind: 'street' | 'square' | 'area' | 'landmark'; score: number; stops: NearStop[] }[];
    /** A street or place names the query better than any stop's own name does. */
    placesFirst: boolean;
}

/** A failed call to the web app; `status` 503 means the web app knows SIRI is down. */
export class WebApiError extends Error {
    constructor(message: string, readonly status: number | null) {
        super(message);
    }
}

interface WebArrival {
    lineId?: string;
    lineName?: string;
    destination?: string;
    expectedArrivalTime?: string;
    minutesRemaining?: number;
    minutesLow?: number | null;
    minutesHigh?: number | null;
    approximate?: boolean;
    closures?: { street?: string }[];
    isEstimate?: boolean;
    status?: string;
    distanceMeters?: number | null;
    metersAway?: number | null;
}

/** SIRI line and direction names arrive HTML-escaped ("Chinchibarra &gt; Buenos Aires"). */
export function decodeEntities(text: string): string {
    return text
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
}

/** Holds a value for a while so repeated calls do not re-pull a list that never changes. */
class Cached<T> {
    private value?: T;
    private fetchedAt = 0;
    private pending?: Promise<T>;

    constructor(private readonly load: () => Promise<T>, private readonly ttlMs: number) { }

    async get(): Promise<T> {
        if (this.value !== undefined && Date.now() - this.fetchedAt < this.ttlMs) {
            return this.value;
        }
        // Callers asking at the same moment share one request.
        this.pending ??= this.load()
            .then(fresh => {
                this.value = fresh;
                this.fetchedAt = Date.now();
                return fresh;
            })
            .finally(() => { this.pending = undefined; });
        return await this.pending;
    }

    /** The last value held, however old — used when a refresh fails but stale data still helps. */
    get stale(): T | undefined {
        return this.value;
    }
}

export class WebApiClient {
    private readonly baseUrl?: string;
    private readonly stops: Cached<BusStop[]>;
    private readonly lines: Cached<BusLine[]>;

    constructor(baseUrl = process.env.WEB_API_URL, private readonly timeoutMs = REQUEST_TIMEOUT_MS) {
        this.baseUrl = baseUrl?.replace(/\/+$/, '') || undefined;
        this.stops = new Cached(() => this.getJson<BusStop[]>('/api/bus/stops'), REFERENCE_TTL_MS);
        this.lines = new Cached(() => this.getJson<BusLine[]>('/api/bus/lines'), REFERENCE_TTL_MS);
    }

    public get isConfigured(): boolean {
        return Boolean(this.baseUrl);
    }

    private async getJson<T>(path: string): Promise<T> {
        if (!this.baseUrl) throw new WebApiError('WEB_API_URL is not set', null);
        let response: Response;
        try {
            response = await fetch(`${this.baseUrl}${path}`, {
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (error) {
            throw new WebApiError(`GET ${path} failed: ${(error as Error).message}`, null);
        }
        if (!response.ok) {
            throw new WebApiError(`GET ${path} -> ${response.status}`, response.status);
        }
        return await response.json() as T;
    }

    public async getStops(): Promise<BusStop[]> {
        return await this.stops.get();
    }

    public async getLines(): Promise<BusLine[]> {
        return await this.lines.get();
    }

    public async getStopName(stopNumber: number | string): Promise<string> {
        try {
            const stops = await this.getStops();
            return stops.find(s => String(s.id) === String(stopNumber))?.name || '';
        } catch (error) {
            // A missing name is cosmetic; the arrivals themselves matter more.
            const stale = this.stops.stale;
            if (stale) return stale.find(s => String(s.id) === String(stopNumber))?.name || '';
            console.warn('[webapi] could not resolve stop name', error);
            return '';
        }
    }

    /** Full arrival detail, for callers that can use more than a line number and a countdown. */
    public async getArrivals(stopNumber: number | string): Promise<StopArrival[]> {
        const raw = await this.getJson<WebArrival[]>(`/api/bus/stop/${stopNumber}/arrivals`);
        return raw
            .filter(a => typeof a.minutesRemaining === 'number')
            .map(a => ({
                lineId: String(a.lineId || ''),
                lineName: decodeEntities(String(a.lineName || '')),
                destination: decodeEntities(String(a.destination || '')),
                minutesRemaining: a.minutesRemaining as number,
                minutesLow: typeof a.minutesLow === 'number' ? a.minutesLow : null,
                minutesHigh: typeof a.minutesHigh === 'number' ? a.minutesHigh : null,
                approximate: Boolean(a.approximate),
                closures: (Array.isArray(a.closures) ? a.closures : []).map(c => decodeEntities(String(c?.street || ''))).filter(Boolean),
                expectedArrivalTime: String(a.expectedArrivalTime || ''),
                isEstimate: Boolean(a.isEstimate),
                status: a.status === 'doubtful' || a.status === 'lost' ? a.status : 'ok',
                distanceMeters: typeof a.distanceMeters === 'number' ? a.distanceMeters : null,
                metersAway: typeof a.metersAway === 'number' ? a.metersAway : null,
            }));
    }

    /** Stops on a street, or near it when it has none. Send a street, never a full address. */
    public async searchPlaces(query: string): Promise<PlaceSearch> {
        const answer = await this.getJson<Partial<PlaceSearch>>(`/api/bus/places?${new URLSearchParams({ q: query })}`);
        return {
            stops: Array.isArray(answer.stops) ? answer.stops : [],
            places: Array.isArray(answer.places) ? answer.places : [],
            placesFirst: Boolean(answer.placesFirst),
        };
    }

    /** The Echo Show map for a stop, a line or (neither) the whole city, sized in dp. */
    public async getMapScene(opts: { stop?: number | string; line?: string; width: number; height: number; theme?: 'dark' | 'light' }): Promise<MapScene> {
        const params = new URLSearchParams({ w: String(opts.width), h: String(opts.height), theme: opts.theme ?? 'dark' });
        if (opts.stop !== undefined) params.set('stop', String(opts.stop));
        if (opts.line) params.set('line', opts.line);
        return await this.getJson<MapScene>(`/api/alexa/map?${params}`);
    }

    /** Fresh bus positions on a frame got from `getMapScene`. */
    public async getMapVehicles(frame: MapFrame, lines: string[]): Promise<MapVehicle[]> {
        const params = new URLSearchParams({
            lat: frame.lat.toFixed(5), lng: frame.lng.toFixed(5),
            z: String(frame.zoom), w: String(frame.width), h: String(frame.height),
        });
        if (lines.length) params.set('lines', lines.join(','));
        const answer = await this.getJson<{ vehicles: MapVehicle[] }>(`/api/alexa/vehicles?${params}`);
        return Array.isArray(answer.vehicles) ? answer.vehicles : [];
    }

    public async getSnapshot(stopNumber: number): Promise<StopSnapshot> {
        const [arrivals, address] = await Promise.all([
            this.getArrivals(stopNumber),
            this.getStopName(stopNumber),
        ]);

        return {
            address,
            arrivals: arrivals
                // lineId is the line number ("9"); lineName is the route ("CAPUCHINOS - ZURGUÉN"),
                // which neither fits the widget's badge nor matches what the skill says aloud.
                .map(a => ({
                    line: a.lineId || a.lineName, minutes: a.minutesRemaining,
                    minutesLow: a.minutesLow, minutesHigh: a.minutesHigh, approximate: a.approximate, status: a.status,
                }))
                .filter(a => a.line !== ''),
        };
    }
}
