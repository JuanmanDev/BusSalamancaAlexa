import { BusService } from './BusService.js';
import { StopArrival, WebApiClient, WebApiError } from './WebApiClient.js';

/**
 * The arrivals of a stop for the voice side of the app: the classic skill, the Alexa+ Action API
 * and the MCP server.
 *
 * They come from the web app's API, which answers with the same arrival model the web page uses
 * (SIRI corrected with the history this app has observed), so the skill, the MCP server, the
 * Action API and the web say the same minutes. Only when the web app cannot be reached does this
 * ask SIRI directly; those minutes are uncorrected and are always said as approximate.
 */

export const DEFAULT_WEB_API_URL = 'https://bussalamanca.juanman.tech';

/**
 * Alexa gives a skill 8 s to answer. Asking the web app and then, if it failed, SIRI directly
 * must fit in that with room for the response, so the fallback only gets what is left.
 */
const ANSWER_BUDGET_MS = 6500;
const MIN_FALLBACK_MS = 1200;

export interface StopReport {
    stopNumber: number;
    stopName: string;
    arrivals: StopArrival[];
    /** web: the shared arrival model; siri-direct: the fallback, uncorrected. */
    source: 'web' | 'siri-direct';
    /** false: the bus service is down; say so instead of "no buses are coming". */
    available: boolean;
    /** false: no such stop in Salamanca. null: could not check (the catalogue is unreachable). */
    known: boolean | null;
}

export class ArrivalsService {
    constructor(
        readonly web = new WebApiClient(process.env.WEB_API_URL || DEFAULT_WEB_API_URL),
        private readonly direct: Pick<BusService, 'getStopInfo'> = new BusService(),
        private readonly budgetMs = ANSWER_BUDGET_MS,
    ) { }

    /** Whether the stop is in the catalogue: null when the catalogue cannot be read. */
    async isKnownStop(stopNumber: number): Promise<boolean | null> {
        try {
            const stops = await this.web.getStops();
            return stops.some(s => String(s.id) === String(stopNumber));
        } catch {
            return null;
        }
    }

    async getStopReport(stopNumber: number): Promise<StopReport> {
        const started = Date.now();
        try {
            const [arrivals, stopName, known] = await Promise.all([
                this.web.getArrivals(stopNumber),
                this.web.getStopName(stopNumber),
                this.isKnownStop(stopNumber),
            ]);
            // A stop with buses due exists, whatever the catalogue says.
            return { stopNumber, stopName, arrivals, source: 'web', available: true, known: arrivals.length ? true : known };
        } catch (error) {
            // The web app answered that SIRI is down: asking SIRI ourselves would not help.
            if (error instanceof WebApiError && error.status === 503) {
                return { stopNumber, stopName: '', arrivals: [], source: 'web', available: false, known: null };
            }
            console.warn('[arrivals] web API unreachable, asking SIRI directly:', (error as Error).message);
        }

        const left = this.budgetMs - (Date.now() - started);
        if (left < MIN_FALLBACK_MS) {
            return { stopNumber, stopName: '', arrivals: [], source: 'siri-direct', available: false, known: null };
        }
        const data = await this.direct.getStopInfo(stopNumber, left);
        if (typeof data === 'string' || data.serviceAvailable === false) {
            return { stopNumber, stopName: '', arrivals: [], source: 'siri-direct', available: false, known: null };
        }
        return {
            stopNumber,
            stopName: data.stopData.address,
            source: 'siri-direct',
            available: true,
            // SIRI names every stop it knows, even with nothing due.
            known: data.stopData.address ? true : null,
            arrivals: data.arrivalData.map(a => ({
                lineId: String(a.line),
                lineName: String(a.line),
                destination: '',
                minutesRemaining: a.minutesRemaining,
                minutesLow: null,
                minutesHigh: null,
                approximate: true,
                closures: [],
                expectedArrivalTime: '',
                isEstimate: false,
                status: 'ok',
                distanceMeters: null,
                metersAway: null,
            })),
        };
    }

    async getStopName(stopNumber: number): Promise<string> {
        try {
            return await this.web.getStopName(stopNumber);
        } catch {
            return '';
        }
    }
}

/**
 * One web client for the whole process: the skill, the Action API and the MCP server share its
 * stop and line caches, so the catalogue is fetched once and not once per surface.
 */
export const sharedWebApi = new WebApiClient(process.env.WEB_API_URL || DEFAULT_WEB_API_URL);
export const arrivalsService = new ArrivalsService(sharedWebApi);
