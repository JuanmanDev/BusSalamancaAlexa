import { HandlerInput, RequestHandler, RequestInterceptor, ResponseInterceptor } from 'ask-sdk-core';
import { Directive, Response, canfulfill } from 'ask-sdk-model';
import * as Alexa from 'ask-sdk-core';
import { messagesFor, plainText, type Messages } from '../i18n/index.js';
import { arrivalsService } from '../services/ArrivalsService.js';
import {
    arrivalsList, briefWarnings, capitalised, chooseSpoken, closuresSentence, doubtSentence, oneLineSentence, rowTiming,
} from '../utils/ArrivalSpeech.js';
import { IStorageService } from '../services/StorageService.js';
import { APLUtils, type StopChoice } from '../utils/APLUtils.js';
import { parseStopNumber } from '../utils/StopNumberParser.js';
import { distancePhrase, nearbyStops, searchStops } from '../utils/stopSearch.js';
import { isSalamancaPostcode, stopsOnStreet, streetOnly } from '../utils/addressStops.js';
import { expandStopName, spokenStopName } from '../utils/stopNames.js';
import { fetchDeviceAddress, type DeviceAddress } from '../services/DeviceAddress.js';
import { normalise } from '../utils/stopSearch.js';
import { BusStop, MapScene, NearStop, PlaceSearch, StopArrival, WebApiError } from '../services/WebApiClient.js';
import { DEFAULT_WEB_API_URL } from '../services/ArrivalsService.js';
import {
    ARRIVALS_EVERY_TICKS, MAP_TICK, MAP_TOKEN, MAX_TICKS, MapSession, Screen, arrivalRowCommands, countCommands,
    fullMapDirective, fullMapSize, initialSlots, mapFromTick, mapScreen, mapStore, resetSlots, stopMapDirective,
    stopMapSize, tickDirective, updateSlots, TOUCH_OPEN_CITY, TOUCH_OPEN_LINE, TOUCH_OPEN_STOP, TOUCH_SAVE_STOP,
} from '../utils/MapAPL.js';
import { WIDGET_PACKAGE_ID } from '../services/WidgetRefresher.js';

/** At most this many buses are read out: a short answer Alexa can say in one breath. */
const SPOKEN_ARRIVALS = 4;
/** And this many when the person says yes to the rest. */
const SPOKEN_REST = 8;
/** After we offer lines, "la 9" is a line and "la 199" a stop: city lines have at most two digits. */
const MAX_LINE_NUMBER = 99;

const CARD_IMAGE_SMALL = "https://m.media-amazon.com/images/I/41E21ldSofL.png";
const CARD_IMAGE_LARGE = "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png";
const WEB_URL = "bussalamanca.juanman.tech";

/** Where the Echo Show downloads the map picture from: the public website, not the internal URL. */
const PUBLIC_WEB_URL = (process.env.PUBLIC_WEB_URL || DEFAULT_WEB_API_URL).replace(/\/+$/, '');

/**
 * The map is asked for while the arrivals are being fetched; if it is not ready by then plus
 * this, the classic card is shown instead. Alexa gives the whole answer 8 s.
 */
const MAP_SCENE_TIMEOUT_MS = 3000;

/**
 * The slot carries only the name: in "paradas de la plaza {street}" Alexa fills "mayor". Each kind
 * of street has its own intent so the kind is not lost; the default is a "calle".
 */
const STREET_INTENT_TYPE: Record<string, string> = {
    SearchStreetIntent: '',
    SearchSquareIntent: 'plaza',
    SearchAvenueIntent: 'avenida',
    SearchPaseoIntent: 'paseo',
    SearchCaminoIntent: 'camino',
    SearchCarreteraIntent: 'carretera',
};

/** Intents that carry a stopNumber slot and that we can fulfil name-free (CanFulfillIntentRequest). */
const FULFILLABLE_INTENTS = new Set([
    'CheckAnyStopIntent', 'AddStopIntent', 'CheckStopIntent', 'CheckMyStopIntent', 'StopNumberOnlyIntent',
    'ListFavoritesIntent', 'NearbyStopsIntent', 'ShowMapIntent', 'CheckLineIntent', ...Object.keys(STREET_INTENT_TYPE),
]);

/** Asked once, on the device, so "paradas cercanas" can use the phone or the Echo's location. */
const GEO_PERMISSION = 'alexa::devices:all:geolocation:read';
/**
 * An Echo is a fixed device and never sends GPS coordinates; for it, "cerca" means the address set
 * for it in the Alexa app.
 */
const ADDRESS_PERMISSION = 'read::alexa:device:all:address';
/**
 * Only ask for it once the manifest of the stage people use declares it: a consent card naming an
 * undeclared permission can get the whole response rejected. Set ALEXA_ADDRESS_PERMISSION=1 when
 * the certified manifest carries it (the address is read either way; the API answers 403 until then).
 */
const CONSENT_PERMISSIONS = process.env.ALEXA_ADDRESS_PERMISSION === '1'
    ? [ADDRESS_PERMISSION, GEO_PERMISSION]
    : [GEO_PERMISSION];

/** How far "cerca" reaches, and how many stops to read out. */
const NEARBY_MAX_METERS = 700;
const NEARBY_LIMIT = 3;

/** line: some lines were left unsaid and the person was asked whether to hear any. */
type PendingAction = 'check' | 'save' | 'line';

/** How long "mi parada es esta" still refers to the stop last answered on that device. */
const LAST_STOP_TTL_MS = 15 * 60 * 1000;

/** "esta", "esa parada", "la de ahora": the person means the stop just answered, not a number. */
const THIS_STOP = /^((la )?(de )?(esta|ésta|esa|ésa|esta misma|esa misma|ahora)( parada)?|(this|that)( one| stop)?|cet arrêt|celui-ci|diese( haltestelle)?|questa( fermata)?|est[ae]( parada)?|ess[ae]( parada)?)$/i;

interface SessionAttrs {
    lastSpeech?: string;
    pendingAction?: PendingAction;
    /** The lines asked about while we still need the stop ("¿en qué parada?"). */
    lines?: string[];
    /** The stop answered in this session: "¿y la línea 9?" is about it. */
    stop?: string;
    /** With pendingAction 'line': the lines already read out, which "sí" skips. */
    readLines?: string[];
}

interface InfoOptions {
    /** Only these lines. */
    lines?: string[];
    /** Every line but these: "sí" after "¿te digo alguna?". */
    skip?: string[];
    /** The person's own stop: said by its name, with no number. */
    mine?: boolean;
    /** The stop was named a moment ago in this session: straight to the buses. */
    followUp?: boolean;
}

function newGeneration(): string {
    return Math.random().toString(36).slice(2, 8);
}

/** Resolves to null instead of throwing or taking longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    return Promise.race([
        promise.catch((error) => {
            console.warn('[map] scene failed:', (error as Error).message);
            return null;
        }),
        new Promise<null>(resolve => setTimeout(() => resolve(null), ms).unref?.()),
    ]);
}

function arrivalRows(arrivals: StopArrival[], t: Messages) {
    return arrivals.map(a => ({
        line: a.lineId, destination: a.destination || a.lineName, ...rowTiming(a, undefined, t),
    }));
}

/** The texts in the language of the device. */
function textsFor(handlerInput: HandlerInput): Messages {
    return messagesFor((handlerInput.requestEnvelope.request as { locale?: string }).locale);
}

/** A stop or street name as it is said: expanded, and marked as Spanish in other languages. */
function said(t: Messages, name: string): string {
    return t.place(spokenStopName(name));
}

/** "C/mno. Miranda, 55" → "C/mno. Miranda 55": in the middle of a sentence the pause would cut the name off. */
function inOneBreath(name: string): string {
    return name.replace(/,\s*s\/n\.?\s*$/i, '').replace(/,\s*(?=\d)/g, ' ');
}

/** The widget's buttons (document.json): open the skill, at a stop when the widget shows one. */
const WIDGET_OPEN = 'widgetOpen';

const TOUCH_ACTIONS = new Set([TOUCH_OPEN_STOP, TOUCH_OPEN_LINE, TOUCH_OPEN_CITY, TOUCH_SAVE_STOP, WIDGET_OPEN]);

/** A street search answer: stops named after the street, or the stops nearest to it. */
type NamedPlace = { name: string; kind: string; stops: NearStop[] };

interface StreetAnswer {
    named: BusStop[];
    place?: NamedPlace;
    /** Several places fit equally well ("mayor": Plaza Mayor, Calle Mayor): offer each one's nearest stop. */
    tied?: NamedPlace[];
}

/** What people say for "here" in "la parada más cercana a {street}". */
const HERE = /^((a )?(mi|mí|aqui|aquí|aca|acá|casa|mi casa|donde estoy|mi ubicacion|mi ubicación|mi posicion|mi posición|este sitio)|me|here|home|my (house|home|location)|moi|ici|chez moi|mir|hier|zu ?hause|meinem standort|qui|casa mia|la mia posizione|aqui|minha casa|mim)$/i;

function randomStop(): number {
    return Math.floor(Math.random() * 250) + 1;
}

export class Handlers {
    /**
     * The stop last answered on each device. In memory, not in session attributes: the arrivals
     * answer closes the session, so "guarda esta parada" arrives in a new one.
     */
    private readonly lastStops = new Map<string, { stop: number; at: number }>();

    constructor(private storageService: IStorageService) { }

    // ---------------------------------------------------------------------
    // Interceptors
    // ---------------------------------------------------------------------

    /** Logs every incoming request. Very useful to see what Alexa+ actually sends. */
    public LoggingRequestInterceptor: RequestInterceptor = {
        process: (handlerInput: HandlerInput) => {
            const req = handlerInput.requestEnvelope.request;
            // The live map ticks every 5 s; one line each would bury everything else.
            if (req.type === 'Alexa.Presentation.APL.UserEvent' && (req as any).arguments?.[0] === MAP_TICK) return;
            const intent = req.type === 'IntentRequest' ? ` intent=${req.intent.name} slots=${JSON.stringify(req.intent.slots ?? {})}` : '';
            // Device tail and screen size tell a real Echo Show from the console simulator.
            const env = handlerInput.requestEnvelope;
            const device = (env.context?.System?.device?.deviceId ?? '').slice(-6) || '-';
            const vp = env.context?.Viewport;
            const screen = vp ? `${vp.pixelWidth}x${vp.pixelHeight}` : 'none';
            console.log(`[REQ] type=${req.type} locale=${(req as any).locale ?? '-'} device=…${device} screen=${screen}${intent}`);
        }
    };

    /**
     * Tracks a device that has the widget even if its UsagesInstalled never arrived: packages up to
     * 1.1.0 did not ask Alexa to send it. Any request from the device lists its installed packages,
     * and a tap on the widget is proof enough.
     */
    public WidgetDeviceInterceptor: RequestInterceptor = {
        process: async (handlerInput: HandlerInput) => {
            const { request, context } = handlerInput.requestEnvelope;
            // Install, removal and errors have their own handlers.
            if (request.type.startsWith('Alexa.DataStore')) return;
            const action = request.type === 'Alexa.Presentation.APL.UserEvent' ? (request as any).arguments?.[0] : undefined;
            if (action === MAP_TICK) return;
            const installed = context?.['Alexa.DataStore.PackageManager']?.installedPackages ?? [];
            if (action !== WIDGET_OPEN && !installed.some(p => p.packageId === WIDGET_PACKAGE_ID)) return;
            const deviceId = context?.System?.device?.deviceId;
            const userId = context?.System?.user?.userId;
            if (!deviceId || !userId) return;
            try {
                await this.storageService.trackWidgetDevice(deviceId, userId, WIDGET_PACKAGE_ID);
            } catch (error) {
                console.error('[widget] could not track the device', error);
            }
        }
    };

    /** Remembers the last spoken text so AMAZON.RepeatIntent can replay it. */
    public RememberSpeechResponseInterceptor: ResponseInterceptor = {
        process: (handlerInput: HandlerInput, response?: Response) => {
            const ssml = (response?.outputSpeech as any)?.ssml as string | undefined;
            if (ssml && response?.shouldEndSession === false) {
                const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
                attrs.lastSpeech = ssml.replace(/<\/?speak>/g, '');
                handlerInput.attributesManager.setSessionAttributes(attrs);
            }
        }
    };

    // ---------------------------------------------------------------------
    // Alexa+ / name-free invocation support
    // ---------------------------------------------------------------------

    /**
     * CanFulfillIntentRequest: Alexa asks "could you handle this intent with these slots?"
     * before routing a name-free request (e.g. "Alexa, ¿cuándo llega el autobús a la parada 199?").
     * Answering accurately here is what allows Alexa (and Alexa+) to pick this skill without
     * the user saying "abre Bus Salamanca".
     */
    public CanFulfillIntentRequestHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'CanFulfillIntentRequest',
        handle: (handlerInput: HandlerInput): Response => {
            const request = handlerInput.requestEnvelope.request as canfulfill.CanFulfillIntentRequest;
            const intentName = request.intent.name;
            const slots = request.intent.slots ?? {};

            const supported = FULFILLABLE_INTENTS.has(intentName);
            const slotResults: Record<string, canfulfill.CanFulfillSlot> = {};
            let allSlotsOk = true;

            for (const [slotName, slot] of Object.entries(slots)) {
                if (slotName === 'street') {
                    const text = (slot.value ?? '').trim();
                    const ok = text.length >= 3 && text !== '?';
                    allSlotsOk = allSlotsOk && ok;
                    slotResults[slotName] = { canUnderstand: ok ? 'YES' : 'NO', canFulfill: ok ? 'YES' : 'NO' };
                    continue;
                }
                if (slotName !== 'stopNumber' && slotName !== 'lineNumber') {
                    // Alexa+ adds slots this model does not use (a city, a time of day).
                    // Marking them NO downgrades a request we can answer to MAYBE, and the
                    // router then skips the skill. They do not change the verdict.
                    slotResults[slotName] = { canUnderstand: 'YES', canFulfill: 'YES' };
                    continue;
                }
                // "cuándo llega el 4" needs no stop: the saved one is used.
                if (intentName === 'CheckLineIntent' && !slot.value) continue;
                const n = parseStopNumber(slot.value);
                const ok = n !== null;
                allSlotsOk = allSlotsOk && ok;
                slotResults[slotName] = {
                    canUnderstand: ok ? 'YES' : 'NO',
                    canFulfill: ok ? 'YES' : 'NO'
                };
            }

            const canFulfill: canfulfill.CanFulfillIntentValues = supported ? (allSlotsOk ? 'YES' : 'MAYBE') : 'NO';

            return handlerInput.responseBuilder
                .withCanFulfillIntent({ canFulfill, slots: slotResults })
                .getResponse();
        }
    };

    // ---------------------------------------------------------------------
    // Core handlers
    // ---------------------------------------------------------------------

    public LaunchRequestHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'LaunchRequest',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            try {
                const userId = Alexa.getUserId(handlerInput.requestEnvelope);
                const stopInfo = await this.storageService.getStop(userId);

                if (stopInfo) {
                    return await this.returnInfoResponse(handlerInput, String(stopInfo), { mine: true });
                }

                // No stop saved yet: ask for it and keep the session open so the user can
                // simply answer with a number ("la 199").
                const example = randomStop();
                const t = textsFor(handlerInput);
                const speechText = t.launchNoStop(t.offerHelp, example, WEB_URL);
                const reprompt = t.launchReprompt(example);

                this.setPending(handlerInput, 'check');

                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    subtitle: t.noStopSubtitle,
                    mainText: speechText,
                    hint: t.hintSaveAlexa(example),
                    reprompt,
                });
            } catch (error) {
                console.error("MAIN ERROR", error);
                return this.errorResponse(handlerInput);
            }
        }
    };

    /** "abre bus salamanca y dime cuándo llega el autobús" → uses the saved stop. */
    public CheckStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'CheckStopIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            // If the LLM attached a stop number to this intent anyway, honour it.
            const n = this.getStopNumberFromSlot(handlerInput);
            if (n !== null) return await this.returnInfoResponse(handlerInput, String(n));
            return await this.LaunchRequestHandler.handle(handlerInput);
        }
    };

    /** "consulta la parada 199" */
    public CheckAnyStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'CheckAnyStopIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const n = this.getStopNumberFromSlot(handlerInput);

            const { lines } = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();

            if (n === null) {
                const example = randomStop();
                const t = textsFor(handlerInput);
                const speechText = t.badNumberAsk(example);
                this.setPending(handlerInput, 'check', lines);
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    mainText: speechText,
                    hint: t.hintCheck(example),
                    reprompt: speechText,
                });
            }

            return await this.returnInfoResponse(handlerInput, String(n), { lines });
        }
    };

    /** "¿cuál es mi parada?" */
    public CheckMyStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'CheckMyStopIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const userId = Alexa.getUserId(handlerInput.requestEnvelope);
            const stopInfo = await this.storageService.getStop(userId);
            const t = textsFor(handlerInput);

            if (!stopInfo) {
                const example = randomStop();
                const speechText = t.myStopNone(example);
                this.setPending(handlerInput, 'save');
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    subtitle: t.noSavedSubtitle,
                    mainText: speechText,
                    hint: t.hintSave(example),
                    reprompt: t.whichSave,
                });
            }

            let addressText = '';
            try {
                const stopName = await arrivalsService.getStopName(Number(stopInfo));
                if (stopName) addressText = t.stopIsIn(said(t, stopName));
            } catch (err) {
                console.error('Error fetching stop details:', err);
            }
            const speechText = t.myStopIs(stopInfo, addressText);

            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: t.savedStopSubtitle(stopInfo),
                mainText: speechText,
                hint: t.hintWhenBus,
                endSession: true,
            });
        }
    };

    /** "cuáles son mis paradas favoritas" */
    public ListFavoritesIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'ListFavoritesIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const userId = Alexa.getUserId(handlerInput.requestEnvelope);
            const favorites = await this.storageService.getFavorites(userId);
            const t = textsFor(handlerInput);
            if (!favorites.length) {
                const example = randomStop();
                const speechText = t.noFavorites(example);
                this.setPending(handlerInput, 'save');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: t.noFavoritesSubtitle,
                    mainText: speechText,
                    hint: t.hintSave(example),
                    reprompt: t.noFavoritesReprompt,
                });
            }

            this.offered(handlerInput, favorites);
            const named = await this.nameStops(favorites);
            const list = t.join(named.map(s => t.favoriteItem(s.number, s.name ? said(t, s.name) : '')));
            const speechText = t.favorites(list, favorites.length);
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: t.favoritesSubtitle(favorites.length),
                mainText: speechText,
                hint: t.hintNearby,
                reprompt: t.favoritesReprompt,
                screenText: t.touchStop,
                choices: named.map(s => ({ id: String(s.number), label: s.name ? expandStopName(s.name) : t.stopLabel(s.number) })),
            });
        }
    };

    /** "qué paradas tengo cerca" — uses the device location, and asks for it the first time. */
    public NearbyStopsIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'NearbyStopsIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const t = textsFor(handlerInput);
            const where = this.readLocation(handlerInput);
            if (where === 'denied' || where === 'missing') {
                // No coordinates, which is always the case on an Echo: use the device's address.
                const address = await fetchDeviceAddress(handlerInput.requestEnvelope);
                if (address && address !== 'denied') {
                    return await this.streetStopsResponse(handlerInput, address);
                }
                const speechText = where === 'denied' || address === 'denied' ? t.locationDenied : t.locationNeeded;
                this.setPending(handlerInput, 'check');
                return handlerInput.responseBuilder
                    .speak(speechText)
                    .reprompt(t.streetOrStopReprompt)
                    .withAskForPermissionsConsentCard(CONSENT_PERMISSIONS)
                    .withShouldEndSession(false)
                    .getResponse();
            }

            let stops: BusStop[];
            try {
                stops = await arrivalsService.web.getStops();
            } catch (error) {
                console.error('nearby catalogue', error);
                return this.errorResponse(handlerInput);
            }
            const near = nearbyStops(stops, where.lat, where.lng, NEARBY_LIMIT, NEARBY_MAX_METERS);
            if (!near.length) {
                const speechText = t.noNearby;
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: t.noNearbySubtitle,
                    mainText: speechText,
                    hint: t.hintStreet,
                    reprompt: t.whichStreetReprompt,
                });
            }

            this.offered(handlerInput, near.map(n => n.stop.id));
            const list = t.join(near.map(n => t.stopItem(n.stop.id, said(t, n.stop.name), t.distance(n.meters))));
            const speechText = t.nearby(list);
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: t.nearbySubtitle,
                mainText: speechText,
                hint: t.hintStop(near[0].stop.id),
                reprompt: t.sayNumber(near[0].stop.id),
                screenText: t.touchStop,
                choices: near.map(n => ({ id: String(n.stop.id), label: expandStopName(n.stop.name), detail: `${Math.round(n.meters)} m` })),
            });
        }
    };

    /** "paradas de Gran Vía" */
    public SearchStreetIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) in STREET_INTENT_TYPE,
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const t = textsFor(handlerInput);
            const heard = this.getSlotText(handlerInput, 'street');
            if (heard && HERE.test(heard.trim())) return await this.NearbyStopsIntentHandler.handle(handlerInput);
            const type = STREET_INTENT_TYPE[Alexa.getIntentName(handlerInput.requestEnvelope)] ?? '';
            const query = heard && heard !== '?' && type && !normalise(heard).startsWith(type) ? `${type} ${heard}` : heard;
            if (!query || query === '?') {
                const speechText = t.askStreet;
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: t.streetSearchSubtitle,
                    mainText: speechText,
                    hint: t.hintStreet,
                    reprompt: speechText,
                });
            }

            let answer: StreetAnswer;
            try {
                answer = await this.findStreet(query);
            } catch (error) {
                console.error('street catalogue', error);
                return this.errorResponse(handlerInput);
            }
            const matches = answer.named;
            if (!matches.length && answer.tied?.length) {
                return this.tiedPlacesResponse(handlerInput, query, answer.tied);
            }
            if (!matches.length && answer.place) {
                return this.nearPlaceResponse(handlerInput, answer.place);
            }
            if (!matches.length) {
                const speechText = t.noStreet(query);
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: t.noResultsSubtitle,
                    mainText: speechText,
                    hint: t.hintCheck(199),
                    reprompt: t.whichStreetReprompt,
                });
            }
            if (matches.length === 1) {
                return await this.returnInfoResponse(handlerInput, String(matches[0].id));
            }
            this.offered(handlerInput, matches.map(s => s.id));
            const list = t.join(matches.map(s => t.stopItem(s.id, said(t, s.name))));
            const speechText = t.severalOnStreet(query, list);
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: t.stopsInSubtitle(query),
                mainText: speechText,
                hint: t.hintStop(matches[0].id),
                reprompt: t.sayNumber(matches[0].id),
                screenText: t.touchStop,
                choices: matches.map(s => ({ id: String(s.id), label: expandStopName(s.name) })),
            });
        }
    };

    /** "guarda la parada 199" */
    public AddStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AddStopIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const n = this.getStopNumberFromSlot(handlerInput);

            if (n === null) {
                // "mi parada es esta" can land here, with the word in the number slot. Anything
                // else is a misheard number: never save another stop in its place.
                if (THIS_STOP.test(this.getSlotText(handlerInput, 'stopNumber') ?? '')) {
                    return await this.saveThisStop(handlerInput);
                }
                const speechText = textsFor(handlerInput).badSaveNumber;
                this.setPending(handlerInput, 'save');
                return handlerInput.responseBuilder
                    .speak(speechText)
                    .reprompt(speechText)
                    .getResponse();
            }

            return await this.saveStopResponse(handlerInput, n);
        }
    };

    /** "mi parada es esta", "guárdala": saves the stop just answered. */
    public SaveThisStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'SaveThisStopIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => await this.saveThisStop(handlerInput),
    };

    /**
     * Bare number answer ("la 199", "parada 199", "199") after we asked a question.
     * Uses the pendingAction in session attributes to decide between check and save.
     */
    public StopNumberOnlyIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'StopNumberOnlyIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const n = this.getStopNumberFromSlot(handlerInput);
            const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();

            if (n === null) {
                const speechText = textsFor(handlerInput).badNumberRepeat;
                return handlerInput.responseBuilder.speak(speechText).reprompt(speechText).getResponse();
            }

            if (attrs.pendingAction === 'save') {
                return await this.saveStopResponse(handlerInput, n);
            }
            if (attrs.pendingAction === 'line' && attrs.stop && n <= MAX_LINE_NUMBER) {
                return await this.returnInfoResponse(handlerInput, attrs.stop, { lines: [String(n)], followUp: true });
            }
            return await this.returnInfoResponse(handlerInput, String(n), { lines: attrs.lines });
        }
    };

    /** "cuándo llega el 4", "las líneas 4 y 9": at the stop said, the one just answered, or the saved one. */
    public CheckLineIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'CheckLineIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const lines = [...new Set(['lineNumber', 'otherLineNumber']
                .map(slot => parseStopNumber(this.getSlotText(handlerInput, slot)))
                .filter(n => n !== null).map(String))];
            const said = this.getStopNumberFromSlot(handlerInput);
            if (said !== null) return await this.returnInfoResponse(handlerInput, String(said), { lines });
            const known = await this.linesAtKnownStop(handlerInput, lines);
            if (known) return known;
            if (!lines.length) return await this.LaunchRequestHandler.handle(handlerInput);

            const t = textsFor(handlerInput);
            const speechText = t.askStopForLine(t.join(lines), randomStop());
            this.setPending(handlerInput, 'check', lines);
            return handlerInput.responseBuilder.speak(speechText).reprompt(speechText).getResponse();
        }
    };

    // ---------------------------------------------------------------------
    // Built-in intents
    // ---------------------------------------------------------------------

    public HelpIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.HelpIntent',
        handle: (handlerInput: HandlerInput): Response => {
            const t = textsFor(handlerInput);
            const speechText = t.help(t.offerHelp, mapScreen(handlerInput.requestEnvelope) ? t.helpMap : '', WEB_URL);
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: t.helpSubtitle,
                mainText: speechText,
                hint: t.hintStreet,
                reprompt: t.helpReprompt,
            });
        }
    };

    public RepeatIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.RepeatIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
            if (attrs.lastSpeech) {
                return handlerInput.responseBuilder.speak(attrs.lastSpeech).reprompt(attrs.lastSpeech).getResponse();
            }
            return await this.LaunchRequestHandler.handle(handlerInput);
        }
    };

    /** "sí" to "¿te digo alguna?" → the lines left; to anything else → which stop; "no" → goodbye. */
    public YesNoIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            return name === 'AMAZON.YesIntent' || name === 'AMAZON.NoIntent';
        },
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            if (name === 'AMAZON.NoIntent') return this.CancelAndStopIntentHandler.handle(handlerInput) as Response;
            const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
            if (attrs.pendingAction === 'line' && attrs.stop) {
                return await this.returnInfoResponse(handlerInput, attrs.stop, { skip: attrs.readLines ?? [], followUp: true });
            }
            const speechText = textsFor(handlerInput).askStopToCheck;
            this.setPending(handlerInput, 'check');
            return handlerInput.responseBuilder.speak(speechText).reprompt(speechText).getResponse();
        }
    };

    /** Unrecognised utterance inside our session. */
    public FallbackIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.FallbackIntent',
        handle: (handlerInput: HandlerInput): Response => {
            const t = textsFor(handlerInput);
            const speechText = t.fallback;
            this.setPending(handlerInput, 'check');
            return handlerInput.responseBuilder
                .speak(speechText)
                .reprompt(t.askStopToCheck)
                .getResponse();
        }
    };

    public CancelAndStopIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            return name === 'AMAZON.CancelIntent' || name === 'AMAZON.StopIntent' || name === 'AMAZON.NavigateHomeIntent';
        },
        handle: (handlerInput: HandlerInput): Response => {
            const t = textsFor(handlerInput);
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: t.byeSubtitle,
                mainText: t.bye,
                hint: t.hintOpen,
                endSession: true,
            });
        }
    };

    public SessionEndedRequestHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'SessionEndedRequest',
        handle: (handlerInput: HandlerInput): Response => {
            const req = handlerInput.requestEnvelope.request as any;
            console.log(`Session ended. reason=${req.reason} error=${JSON.stringify(req.error ?? null)}`);
            return handlerInput.responseBuilder.getResponse();
        }
    };

    /** Alexa refused an earlier answer of ours. It takes no reply; the log is the only trace of why. */
    public ExceptionEncounteredHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'System.ExceptionEncountered',
        handle: (handlerInput: HandlerInput): Response => {
            const req = handlerInput.requestEnvelope.request as any;
            console.error(`Alexa refused an answer. error=${JSON.stringify(req.error ?? null)} cause=${JSON.stringify(req.cause ?? null)}`);
            return handlerInput.responseBuilder.getResponse();
        }
    };

    /**
     * Any IntentRequest we don't know (e.g. a new built-in Alexa+ sends). When it carries a stop
     * number anyway ("number", "parada"...), the person asked about a stop: answer that. Otherwise
     * treat it like fallback.
     */
    public UnknownIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            const n = this.getStopNumberFromAnySlot(handlerInput);
            if (n !== null) {
                console.warn(`Unhandled intent ${name} carried stop ${n}: answering it`);
                return await this.returnInfoResponse(handlerInput, String(n));
            }
            console.warn(`Unhandled intent: ${name}`);
            return this.FallbackIntentHandler.handle(handlerInput) as Response;
        }
    };

    // ---------------------------------------------------------------------
    // Echo Show widget lifecycle
    //
    // These arrive outside any conversation, when the user installs or removes the widget from
    // the device. The device id is what the Data Store REST API pushes to, so it is the whole
    // point of handling them: WidgetRefresher can only reach devices recorded here.
    // ---------------------------------------------------------------------

    /** "muéstrame el mapa", "dónde están los autobuses de la línea 4": the live map, full screen. */
    public ShowMapIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'ShowMapIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const lineValue = Alexa.getSlotValue(handlerInput.requestEnvelope, 'lineNumber');
            const lineNumber = parseStopNumber(lineValue);
            // "por dónde va el 9" to a speaker: no map to show, but how far it is can be said.
            if (lineNumber !== null && !mapScreen(handlerInput.requestEnvelope)) {
                const known = await this.linesAtKnownStop(handlerInput, [String(lineNumber)]);
                if (known) return known;
            }
            return await this.showMap(handlerInput, lineNumber !== null ? String(lineNumber) : undefined);
        }
    };

    /**
     * A tap on the Echo Show: a stop in a list, a bus in the arrivals panel (its line's map), the
     * map buttons. Answered like the matching voice request. Taps only arrive while the skill's
     * session is open, which the map screens keep open on purpose.
     */
    public TouchHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            const request = handlerInput.requestEnvelope.request as any;
            return request.type === 'Alexa.Presentation.APL.UserEvent' && TOUCH_ACTIONS.has(request.arguments?.[0]);
        },
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const args = ((handlerInput.requestEnvelope.request as any).arguments ?? []) as unknown[];
            const [action, value, from] = [0, 1, 2].map(i => String(args[i] ?? ''));
            const stop = parseStopNumber(value);
            const backStop = parseStopNumber(from) ?? undefined;
            console.log(`[touch] ${action} ${value}`);
            switch (action) {
                case TOUCH_OPEN_STOP:
                    if (stop !== null) return await this.returnInfoResponse(handlerInput, String(stop));
                    break;
                case TOUCH_OPEN_LINE:
                    if (/^[A-Za-z0-9]{1,6}$/.test(value)) return await this.showMap(handlerInput, value, backStop);
                    break;
                case TOUCH_OPEN_CITY:
                    return await this.showMap(handlerInput, undefined, backStop);
                case TOUCH_SAVE_STOP:
                    if (stop !== null) return await this.saveFromScreen(handlerInput, stop);
                    break;
                case WIDGET_OPEN:
                    // A tap on the widget starts a new session, so it can answer like "abre Bus Salamanca".
                    if (stop !== null) return await this.returnInfoResponse(handlerInput, String(stop), { mine: true });
                    return await this.LaunchRequestHandler.handle(handlerInput) as Response;
            }
            return handlerInput.responseBuilder.getResponse();
        }
    };

    /** The live map of a line, or of every bus; `backStop` adds a button back to that stop. */
    private async showMap(handlerInput: HandlerInput, line?: string, backStop?: number): Promise<Response> {
        this.forgetLines(handlerInput);
        const screen = mapScreen(handlerInput.requestEnvelope);
        const t = textsFor(handlerInput);
        if (!screen) {
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: t.mapSubtitle,
                mainText: t.mapNeedsScreen(WEB_URL),
                hint: t.hintCheck(199),
                endSession: true,
            });
        }

        const { width, height } = fullMapSize(screen);
        let scene: MapScene;
        try {
            scene = await arrivalsService.web.getMapScene({ line, width, height });
        } catch (error) {
            if (error instanceof WebApiError && error.status === 404 && line) {
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    subtitle: t.lineTitle(line),
                    mainText: t.noSuchLine(line),
                    hint: t.hintMap,
                    endSession: true,
                });
            }
            console.error('[map] scene failed:', error);
            return APLUtils.cardForText(handlerInput, {
                title: t.unavailableTitle,
                subtitle: t.mapSubtitle,
                mainText: t.mapUnavailable,
                hint: t.hintCheck(199),
                endSession: true,
            });
        }

        const count = scene.vehicles.length;
        const slots = initialSlots(scene.vehicles);
        const map: MapSession = {
            kind: line ? 'line' : 'city', frame: scene.frame, lines: scene.lines, slots, pool: slots.length, ticks: 0, gen: newGeneration(),
        };
        const directive = fullMapDirective({
            screen,
            t,
            title: line ? t.lineTitle(line) : t.liveTitle,
            subtitle: line ? t.lineMapSubtitle : t.cityMapSubtitle,
            count,
            imageUrl: PUBLIC_WEB_URL + scene.image,
            attribution: scene.attribution,
            map,
            actions: [
                ...(backStop !== undefined ? [{ label: t.backToStop(backStop), args: [TOUCH_OPEN_STOP, String(backStop)] }] : []),
                ...(line ? [{ label: t.wholeNetwork, args: [TOUCH_OPEN_CITY, backStop !== undefined ? String(backStop) : ''] }] : []),
            ],
        });
        mapStore.put(Alexa.getDeviceId(handlerInput.requestEnvelope), map);

        const howMany = t.busesSpeech(count);
        const speech = line ? t.lineMapSpeech(line, howMany) : t.cityMapSpeech(howMany);
        return this.liveMapResponse(handlerInput, directive, speech, line ? t.lineCard(line) : t.mapCard);
    }

    /**
     * One step of the live map: new positions (and, on the stop view, fresh arrivals every 30 s),
     * sent back as commands that glide the buses, followed by the request for the next step.
     */
    public MapTickHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            const request = handlerInput.requestEnvelope.request as any;
            return request.type === 'Alexa.Presentation.APL.UserEvent' && request.arguments?.[0] === MAP_TICK;
        },
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const request = handlerInput.requestEnvelope.request as any;
            const gen = String(request.arguments?.[1] ?? '');
            const deviceId = Alexa.getDeviceId(handlerInput.requestEnvelope);
            // A tick from a map that has since been replaced (another stop, the city map): drop
            // it, or two loops would run side by side.
            const latest = mapStore.latest(deviceId);
            if (!gen || (latest && latest !== gen)) {
                return handlerInput.responseBuilder.getResponse();
            }
            // Normally the map is in memory; after a restart it is rebuilt from the tick itself.
            const known = mapStore.get(gen);
            const rebuilt = known ? null : mapFromTick(gen, request.arguments?.[2]);
            if (!known && !rebuilt) return handlerInput.responseBuilder.getResponse();
            const map = (known ?? { ...rebuilt!, slots: [] }) as MapSession;

            map.ticks += 1;
            const keepGoing = map.ticks < MAX_TICKS;
            const wantArrivals = map.kind === 'stop' && map.stop !== undefined && map.rows !== undefined
                && map.ticks % ARRIVALS_EVERY_TICKS === 0;

            const [vehicles, arrivals] = await Promise.all([
                arrivalsService.web.getMapVehicles(map.frame, map.lines).catch((error) => {
                    console.warn('[map] tick positions failed:', (error as Error).message);
                    return null;
                }),
                wantArrivals
                    ? arrivalsService.web.getArrivals(map.stop!).catch(() => null)
                    : Promise.resolve(null),
            ]);

            const t = textsFor(handlerInput);
            const commands: any[] = [];
            // A failed refresh changes nothing on screen: the buses stay put until the next one.
            if (vehicles) {
                const update = known ? updateSlots(map.slots, vehicles) : resetSlots(map.pool, vehicles);
                map.slots = update.slots;
                commands.push(...update.commands);
                if (map.kind !== 'stop') commands.push(...countCommands(vehicles.length, t));
            }
            if (arrivals) commands.push(...arrivalRowCommands(map.rows!, arrivalRows(arrivals, t)));

            if (vehicles || known) {
                if (keepGoing) mapStore.put(deviceId, map); else mapStore.drop(map.gen);
            }
            handlerInput.responseBuilder.addDirective(tickDirective(commands, keepGoing, map, t) as Directive);
            if (!keepGoing) handlerInput.responseBuilder.withShouldEndSession(true);
            return handlerInput.responseBuilder.getResponse();
        }
    };

    public WidgetInstalledHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            ['Alexa.DataStore.PackageManager.UsagesInstalled', 'Alexa.DataStore.PackageManager.UpdateRequest']
                .includes(handlerInput.requestEnvelope.request.type),
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            // An updated widget needs a full push too. Its packageId is on the request, not in a payload.
            const request = handlerInput.requestEnvelope.request as any;
            const packageId = request.payload?.packageId ?? request.packageId ?? WIDGET_PACKAGE_ID;
            const deviceId = Alexa.getDeviceId(handlerInput.requestEnvelope);
            const userId = Alexa.getUserId(handlerInput.requestEnvelope);

            if (deviceId && userId) {
                await this.storageService.addWidgetDevice(deviceId, userId, packageId);
                console.log(`[widget] ${request.type.split('.').pop()} packageId=${packageId} device=${deviceId}`);
            } else {
                console.warn(`[widget] ${request.type} without deviceId/userId, cannot track`);
            }
            return handlerInput.responseBuilder.getResponse();
        }
    };

    public WidgetRemovedHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'Alexa.DataStore.PackageManager.UsagesRemoved',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const packageId = (handlerInput.requestEnvelope.request as any).payload?.packageId ?? WIDGET_PACKAGE_ID;
            const deviceId = Alexa.getDeviceId(handlerInput.requestEnvelope);

            if (deviceId) {
                await this.storageService.removeWidgetDevice(deviceId, packageId);
                console.log(`[widget] removed packageId=${packageId} device=${deviceId}`);
            }
            return handlerInput.responseBuilder.getResponse();
        }
    };

    /**
     * Data store and package manager problems. Nothing to say to the user — a widget has no
     * conversation — but these are the only signal that pushes are silently not landing.
     */
    public WidgetErrorHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            const type = handlerInput.requestEnvelope.request.type;
            return type === 'Alexa.DataStore.Error'
                || type === 'Alexa.DataStore.PackageManager.InstallationError';
        },
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const req = handlerInput.requestEnvelope.request as any;
            const deviceId = Alexa.getDeviceId(handlerInput.requestEnvelope);
            console.warn(`[widget] ${req.type} device=${deviceId ?? '-'} error=${JSON.stringify(req.error ?? req.payload ?? null)}`);

            // A device that is gone for good should stop being pushed to.
            if (req.error?.type === 'DEVICE_PERMANENTLY_UNAVAILABLE' && deviceId) {
                await this.storageService.removeWidgetDevice(deviceId, WIDGET_PACKAGE_ID);
            }
            return handlerInput.responseBuilder.getResponse();
        }
    };

    public ErrorHandler: Alexa.ErrorHandler = {
        canHandle: () => true,
        handle: (handlerInput, error) => {
            console.error(`Error handled: ${error.message}`, error.stack);
            return this.errorResponse(handlerInput);
        }
    };

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    private getSlotText(handlerInput: HandlerInput, slotName: string): string | null {
        const request = handlerInput.requestEnvelope.request;
        if (request.type !== 'IntentRequest') return null;
        const value = request.intent.slots?.[slotName]?.value;
        const text = value?.trim();
        return text ? text : null;
    }

    /**
     * "Paradas cercanas" on an Echo: the stops on the street of the device's address. The address
     * is only matched against stop names here; it is not stored, logged or sent anywhere.
     */
    private async streetStopsResponse(handlerInput: HandlerInput, address: DeviceAddress): Promise<Response> {
        const t = textsFor(handlerInput);
        const line = String(address.addressLine1 ?? '').trim();
        const street = streetOnly(line);
        const city = normalise(String(address.city ?? ''));
        if (city && city !== 'salamanca' && !isSalamancaPostcode(address.postalCode)) {
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: t.outOfTownSubtitle,
                mainText: t.outOfTown,
                hint: t.hintStreet,
                reprompt: t.whichStreetReprompt,
            });
        }

        let stops: BusStop[];
        try {
            stops = await arrivalsService.web.getStops();
        } catch (error) {
            console.error('street catalogue', error);
            return this.errorResponse(handlerInput);
        }
        const onStreet = stopsOnStreet(stops, line, NEARBY_LIMIT);
        this.setPending(handlerInput, 'check');
        if (!onStreet.length) {
            // Only the street goes to our own web app, never the house number; nothing is logged.
            const near = await arrivalsService.web.searchPlaces(street).catch(() => null);
            const place = near?.places.find(p => p.kind === 'street' || p.kind === 'square');
            if (place) return this.nearPlaceResponse(handlerInput, place, true);
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: t.nearbySubtitle,
                mainText: t.noStopsOnYourStreet(t.place(street)),
                hint: t.hintStreet,
                reprompt: t.whichStreetReprompt,
            });
        }
        this.offered(handlerInput, onStreet.map(s => s.stop.id));
        const first = onStreet[0]!.stop;
        const speechText = onStreet.length === 1
            ? t.oneOnYourStreet(first.id, said(t, first.name))
            : t.severalOnYourStreet(t.join(onStreet.map(s => t.stopItem(s.stop.id, said(t, s.stop.name)))));
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: t.yourStreetSubtitle,
            mainText: speechText,
            hint: t.hintStop(first.id),
            reprompt: t.sayNumber(first.id),
            screenText: t.touchStop,
            choices: onStreet.map(s => ({ id: String(s.stop.id), label: expandStopName(s.stop.name) })),
        });
    }

    /**
     * Stops named after the street; when it has none, or another street or place fits the words
     * better, the stops nearest to that place. The search lives in the web app, which has the
     * street index; if it is out of reach, the stop names alone still answer most streets.
     */
    private async findStreet(query: string): Promise<StreetAnswer> {
        let search: PlaceSearch | null = null;
        try {
            search = await arrivalsService.web.searchPlaces(query);
        } catch (error) {
            console.warn('[street] place search unavailable, names only:', (error as Error).message);
        }
        if (search) {
            const named: BusStop[] = search.stops.slice(0, 3).map(s => ({ id: String(s.id), name: s.name, lines: s.lines ?? [] }));
            const place = search.places[0];
            if (place && (search.placesFirst || !named.length)) {
                // Same score, different place: do not pick one by alphabetical accident.
                const tied = search.places.filter(p => p.score === place.score && p.stops.length);
                if (tied.length > 1) return { named: [], tied: tied.slice(0, 3) };
                return { named: [], place };
            }
            return { named };
        }
        const stops = await arrivalsService.web.getStops();
        return { named: searchStops(stops, query, 3) };
    }

    /** "Las paradas más cercanas a Calle del Pico de Jálama son la 199, Camino Miranda, 55, a 10 metros…" */
    private nearPlaceResponse(handlerInput: HandlerInput, place: NamedPlace, yourStreet = false): Response {
        const near = place.stops.slice(0, NEARBY_LIMIT);
        this.offered(handlerInput, near.map(n => n.id));
        const t = textsFor(handlerInput);
        const list = t.join(near.map(n => t.stopItem(n.id, said(t, n.name), t.distance(n.meters))));
        const where = yourStreet ? t.yourStreet(t.place(place.name)) : t.place(place.name);
        const speechText = t.nearestToPlace(where, list, near.length);
        this.setPending(handlerInput, 'check');
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: t.nearPlaceSubtitle(place.name),
            mainText: speechText,
            hint: t.hintStop(near[0]!.id),
            reprompt: t.sayNumber(near[0]!.id),
            screenText: t.nearPlaceScreen(place.name),
            choices: near.map(n => ({ id: String(n.id), label: expandStopName(n.name), detail: t.metersAway(n.meters) })),
        });
    }

    /** "mayor": Plaza Mayor and Calle Mayor fit as well. The nearest stop of each, named by its place. */
    private tiedPlacesResponse(handlerInput: HandlerInput, query: string, places: NamedPlace[]): Response {
        const options = places.map(p => ({ place: p.name, stop: p.stops[0]! }));
        this.offered(handlerInput, options.map(o => o.stop.id));
        const t = textsFor(handlerInput);
        const list = t.join(options.map(o =>
            t.tiedItem(t.place(o.place), t.stopItem(o.stop.id, said(t, o.stop.name), t.distance(o.stop.meters)))));
        const speechText = t.tied(query, list);
        this.setPending(handlerInput, 'check');
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: t.tiedSubtitle(query),
            mainText: speechText,
            hint: t.hintStop(options[0]!.stop.id),
            reprompt: t.tiedReprompt(options[0]!.stop.id),
            screenText: t.tiedScreen(query),
            choices: options.map(o => ({ id: String(o.stop.id), label: expandStopName(o.stop.name), detail: `${o.place} · ${t.metersAway(o.stop.meters)}` })),
        });
    }

    /** Device location when the person allowed it. 'denied' means they said no; 'missing' means we have not asked. */
    private readLocation(handlerInput: HandlerInput): { lat: number; lng: number } | 'denied' | 'missing' {
        const geo = (handlerInput.requestEnvelope.context as { Geolocation?: {
            coordinate?: { latitudeInDegrees?: number; longitudeInDegrees?: number };
            locationServices?: { access?: string };
        } }).Geolocation;
        if (geo?.locationServices?.access === 'DISABLED') return 'denied';
        const lat = geo?.coordinate?.latitudeInDegrees;
        const lng = geo?.coordinate?.longitudeInDegrees;
        if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng };
        return 'missing';
    }

    private async nameStops(numbers: number[]): Promise<{ number: number; name: string }[]> {
        const named = await Promise.all(numbers.map(async number => {
            try {
                return { number, name: await arrivalsService.getStopName(number) };
            } catch {
                return { number, name: '' };
            }
        }));
        return named;
    }

    private getStopNumberFromSlot(handlerInput: HandlerInput): number | null {
        const request = handlerInput.requestEnvelope.request;
        if (request.type !== 'IntentRequest') return null;
        const slot = request.intent.slots?.stopNumber;
        if (!slot) return null;

        // Prefer resolved value (Alexa+ may resolve to a canonical value), fall back to raw value.
        const resolved = slot.resolutions?.resolutionsPerAuthority
            ?.find(r => r.status?.code === 'ER_SUCCESS_MATCH')?.values?.[0]?.value?.name;
        return parseStopNumber(resolved) ?? parseStopNumber(slot.value) ?? parseStopNumber((slot as any).slotValue?.value);
    }

    /** A stop number in a slot whose name says it is one, for intents this model does not define. */
    private getStopNumberFromAnySlot(handlerInput: HandlerInput): number | null {
        const request = handlerInput.requestEnvelope.request;
        if (request.type !== 'IntentRequest') return null;
        for (const [slotName, slot] of Object.entries(request.intent.slots ?? {})) {
            if (!/stop|parada|numero|número|number/i.test(slotName)) continue;
            const n = parseStopNumber(slot.value) ?? parseStopNumber((slot as any).slotValue?.value);
            if (n !== null) return n;
        }
        return null;
    }

    /** These lines at the stop answered in this session, or else the saved one; null with neither. */
    private async linesAtKnownStop(handlerInput: HandlerInput, lines: string[]): Promise<Response | null> {
        const { stop } = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
        if (stop) return await this.returnInfoResponse(handlerInput, stop, { lines, followUp: true });
        const saved = await this.storageService.getStop(Alexa.getUserId(handlerInput.requestEnvelope));
        return saved ? await this.returnInfoResponse(handlerInput, String(saved), { lines, mine: true }) : null;
    }

    /** Drops what was pending about lines, so it cannot reach the answer about another stop. */
    private forgetLines(handlerInput: HandlerInput) {
        const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
        delete attrs.lines;
        delete attrs.readLines;
        if (attrs.pendingAction === 'line') delete attrs.pendingAction;
        handlerInput.attributesManager.setSessionAttributes(attrs);
    }

    private setPending(handlerInput: HandlerInput, action: PendingAction, lines?: string[]) {
        const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
        attrs.pendingAction = action;
        attrs.lines = lines;
        handlerInput.attributesManager.setSessionAttributes(attrs);
    }

    private errorResponse(handlerInput: HandlerInput): Response {
        return handlerInput.responseBuilder
            .speak(textsFor(handlerInput).error)
            .withShouldEndSession(true)
            .getResponse();
    }

    /**
     * "★ Guardar parada" on the stop screen: saved, said briefly, and the button says so. The map
     * stays as it is: the session is left open like every map answer, so the buses keep moving.
     */
    private async saveFromScreen(handlerInput: HandlerInput, stopNumber: number): Promise<Response> {
        const userId = Alexa.getUserId(handlerInput.requestEnvelope);
        try {
            await this.storageService.saveStop(userId, stopNumber);
        } catch (error) {
            console.error('Storage save error:', error);
            return handlerInput.responseBuilder.speak(textsFor(handlerInput).saveFromScreenError).getResponse();
        }
        return handlerInput.responseBuilder
            .speak(textsFor(handlerInput).savedFromScreen(stopNumber))
            .addDirective({
                type: 'Alexa.Presentation.APL.ExecuteCommands',
                token: MAP_TOKEN,
                commands: [{ type: 'SetValue', componentId: 'saveLabel', property: 'text', value: textsFor(handlerInput).savedButton }],
            } as Directive)
            .getResponse();
    }

    private async saveThisStop(handlerInput: HandlerInput): Promise<Response> {
        const last = this.lastStops.get(this.deviceKey(handlerInput));
        if (last && Date.now() - last.at < LAST_STOP_TTL_MS) {
            return await this.saveStopResponse(handlerInput, last.stop);
        }
        const speechText = textsFor(handlerInput).whichSave;
        this.setPending(handlerInput, 'save');
        return handlerInput.responseBuilder.speak(speechText).reprompt(speechText).getResponse();
    }

    private deviceKey(handlerInput: HandlerInput): string {
        const system = handlerInput.requestEnvelope.context.System;
        // Per person and device: the Echo in the kitchen and the phone are talking about different stops.
        return `${system.user.userId}|${system.device?.deviceId ?? ''}`;
    }

    private rememberStop(handlerInput: HandlerInput, stop: number) {
        const now = Date.now();
        for (const [key, value] of this.lastStops) {
            if (now - value.at >= LAST_STOP_TTL_MS) this.lastStops.delete(key);
        }
        this.lastStops.set(this.deviceKey(handlerInput), { stop, at: now });
    }

    /** Several stops have just been offered: "esta" no longer points at any single one. */
    private offered(handlerInput: HandlerInput, stops: (number | string)[]) {
        if (stops.length === 1) this.rememberStop(handlerInput, Number(stops[0]));
        else this.lastStops.delete(this.deviceKey(handlerInput));
    }

    private async saveStopResponse(handlerInput: HandlerInput, stopNumber: number): Promise<Response> {
        const userId = Alexa.getUserId(handlerInput.requestEnvelope);
        const t = textsFor(handlerInput);
        try {
            await this.storageService.saveStop(userId, stopNumber);
        } catch (error) {
            console.error('Storage save error:', error);
            return handlerInput.responseBuilder
                .speak(t.saveError)
                .withShouldEndSession(true)
                .getResponse();
        }

        let name = '';
        try {
            const stopName = await arrivalsService.getStopName(stopNumber);
            if (stopName) name = said(t, stopName);
        } catch { /* best effort */ }

        return APLUtils.cardForText(handlerInput, {
            title: "Bus Salamanca",
            subtitle: t.savedSubtitle(stopNumber),
            mainText: t.saved(stopNumber, name),
            hint: t.hintOpen,
            endSession: true,
        });
    }

    private async returnInfoResponse(handlerInput: HandlerInput, stopInfo: string, options: InfoOptions = {}): Promise<Response> {
        const t = textsFor(handlerInput);
        const lines = options.lines?.length ? options.lines : undefined;
        const { skip } = options;
        try {
            console.debug('returnInfoResponse - stopInfo', stopInfo);
            this.forgetLines(handlerInput);
            // Asking about another stop ends "esta" for the previous one, even if this one fails.
            this.lastStops.delete(this.deviceKey(handlerInput));
            // On an Echo Show the map is fetched alongside the arrivals, not after them.
            // Asked about some lines, the answer is short: no map beside it.
            const screen = lines || skip ? null : mapScreen(handlerInput.requestEnvelope);
            const scenePromise = screen
                ? within(arrivalsService.web.getMapScene({
                    stop: stopInfo, width: stopMapSize(screen).mapWidth, height: stopMapSize(screen).height,
                }), MAP_SCENE_TIMEOUT_MS)
                : Promise.resolve(null);
            const report = await arrivalsService.getStopReport(Number(stopInfo));

            // SIRI down (or answering with nothing at all) is not "no buses are coming": saying
            // that to someone standing at a stop would send them home on bad information.
            if (!report.available) {
                return APLUtils.cardForText(handlerInput, {
                    title: t.unavailableTitle,
                    subtitle: t.cannotCheckSubtitle,
                    mainText: t.serviceUnavailable,
                    hint: t.hintRetry,
                    endSession: true,
                });
            }

            if (report.arrivals.length === 0 && report.known === false) {
                return APLUtils.cardForText(handlerInput, {
                    title: t.stopCardTitle(stopInfo),
                    subtitle: t.unknownStopSubtitle,
                    mainText: t.unknownStop(stopInfo),
                    hint: t.hintCheck(199),
                    endSession: true,
                });
            }

            this.rememberStop(handlerInput, Number(stopInfo));

            const name = report.stopName ? said(t, report.stopName) : '';
            const due = report.arrivals.filter(a => (!lines || lines.includes(a.lineId)) && !skip?.includes(a.lineId));
            const { spoken, otherLines } = chooseSpoken(due, skip ? SPOKEN_REST : SPOKEN_ARRIVALS);
            const notDue = (lines ?? []).filter(line => !due.some(a => a.lineId === line)).map(t.lineNotDue);
            let linesText: string;
            if (lines?.length === 1 && due.length) {
                // One line is a question about that bus: how far it is, and the reason of any doubt.
                const buses = due.slice(0, 2);
                linesText = [oneLineSentence(buses, t), doubtSentence(buses, t), closuresSentence(buses, t)].filter(Boolean).join(' ');
            } else if (due.length) {
                linesText = [`${capitalised(arrivalsList(spoken, t))}.`, briefWarnings(spoken, t), ...notDue].filter(Boolean).join(' ');
            } else {
                linesText = notDue.length ? notDue.join(' ') : t.noArrivals;
            }
            if (otherLines.length) linesText += ` ${t.moreLines(otherLines)}`;

            const place = report.stopName ? said(t, inOneBreath(report.stopName)) : '';
            const heading = options.followUp ? '' : options.mine && place ? t.atMyStop(place) : t.intro(stopInfo, place);
            // After "En Plaza Mayor," the sentence goes on in lower case.
            const speech = heading + (heading.endsWith(', ') ? linesText.charAt(0).toLowerCase() + linesText.slice(1) : linesText);

            const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
            attrs.stop = stopInfo;
            handlerInput.attributesManager.setSessionAttributes(attrs);

            // Echo Show: the stop and its arrivals beside a live map of the buses coming.
            const scene = screen ? await scenePromise : null;
            if (screen && scene) {
                return this.stopMapResponse(handlerInput, screen, scene, Number(stopInfo), report.stopName, report.arrivals, speech);
            }

            if (due.length === 0) {
                return APLUtils.cardForText(handlerInput, {
                    title: t.stopCardTitle(stopInfo),
                    subtitle: t.noArrivalsSubtitle,
                    mainText: lines || skip ? speech : t.noArrivalsAt(stopInfo, name),
                    hint: t.hintCheck(199),
                    endSession: true,
                });
            }

            if (Alexa.getSupportedInterfaces(handlerInput.requestEnvelope)['Alexa.Presentation.APL']) {
                handlerInput.responseBuilder.addDirective(
                    APLUtils.createDirectivePayload(stopInfo, expandStopName(report.stopName), due.slice(0, 6).map(a => ({
                        line: a.lineId,
                        minutesRemaining: a.minutesRemaining,
                        ...rowTiming(a, undefined, t),
                    })), t)
                );
            }

            const builder = handlerInput.responseBuilder
                .withStandardCard(t.stopCardTitle(stopInfo), plainText(linesText), CARD_IMAGE_SMALL, CARD_IMAGE_LARGE);
            // The microphone opens only when something was left unsaid.
            if (!otherLines.length) return builder.speak(speech).withShouldEndSession(true).getResponse();

            attrs.pendingAction = 'line';
            attrs.readLines = [...(skip ?? []), ...spoken.map(a => a.lineId)];
            handlerInput.attributesManager.setSessionAttributes(attrs);
            return builder
                .speak(`${speech} ${t.offerLines(otherLines.length)}`)
                .reprompt(t.offerLinesReprompt(otherLines[0]))
                .withShouldEndSession(false)
                .getResponse();

        } catch (error) {
            console.error('Error in returnInfoResponse:', error);
            return this.errorResponse(handlerInput);
        }
    }

    // ---------------------------------------------------------------------
    // Live map (Echo Show)
    // ---------------------------------------------------------------------

    /** Arrivals on the left, live map on the right. The session stays open so the buses move. */
    private stopMapResponse(
        handlerInput: HandlerInput, screen: Screen, scene: MapScene,
        stopNumber: number, stopName: string, arrivals: StopArrival[], speech: string,
    ): Response {
        const slots = initialSlots(scene.vehicles);
        const map: MapSession = {
            kind: 'stop', frame: scene.frame, lines: scene.lines, slots, pool: slots.length, ticks: 0, gen: newGeneration(), stop: stopNumber,
        };
        const { directive } = stopMapDirective({
            screen,
            stopNumber,
            stopName: expandStopName(stopName || scene.stop?.name || ''),
            arrivals: arrivalRows(arrivals, textsFor(handlerInput)),
            t: textsFor(handlerInput),
            imageUrl: PUBLIC_WEB_URL + scene.image,
            attribution: scene.attribution,
            map,
        });
        mapStore.put(Alexa.getDeviceId(handlerInput.requestEnvelope), map);
        return this.liveMapResponse(handlerInput, directive, speech, textsFor(handlerInput).stopCardTitle(String(stopNumber)));
    }

    /**
     * The map responses leave `shouldEndSession` unset on purpose: on a screen device that keeps
     * the session (and the document's UserEvents) alive without opening the microphone. Every
     * other response in this skill sets it explicitly; this is the one exception, and only when
     * the device draws APL.
     */
    private liveMapResponse(handlerInput: HandlerInput, directive: any, speech: string, cardTitle: string): Response {
        return handlerInput.responseBuilder
            .speak(speech)
            .addDirective(directive)
            .withStandardCard(cardTitle, plainText(speech), CARD_IMAGE_SMALL, CARD_IMAGE_LARGE)
            .getResponse();
    }

}
