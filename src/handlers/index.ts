import { HandlerInput, RequestHandler, RequestInterceptor, ResponseInterceptor } from 'ask-sdk-core';
import { Directive, Response, canfulfill } from 'ask-sdk-model';
import * as Alexa from 'ask-sdk-core';
import { SERVICE_UNAVAILABLE } from '../services/BusService.js';
import { arrivalsService } from '../services/ArrivalsService.js';
import { arrivalsSentence, closuresSentence, doubtSentence, rowTiming } from '../utils/ArrivalSpeech.js';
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
    'ListFavoritesIntent', 'NearbyStopsIntent', 'ShowMapIntent', ...Object.keys(STREET_INTENT_TYPE),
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

const OFFER_HELP = 'Puedo decirte tus paradas favoritas, las que tienes cerca, o buscar una por una calle. '
    + 'Di "mis paradas favoritas", "paradas cercanas", o "paradas de Gran Vía".';

type PendingAction = 'check' | 'save';

interface SessionAttrs {
    lastSpeech?: string;
    pendingAction?: PendingAction;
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

function arrivalRows(arrivals: StopArrival[]) {
    return arrivals.map(a => ({
        line: a.lineId, destination: a.destination || a.lineName, ...rowTiming(a),
    }));
}

const TOUCH_ACTIONS = new Set([TOUCH_OPEN_STOP, TOUCH_OPEN_LINE, TOUCH_OPEN_CITY, TOUCH_SAVE_STOP]);

/** A street search answer: stops named after the street, or the stops nearest to it. */
type NamedPlace = { name: string; kind: string; stops: NearStop[] };

interface StreetAnswer {
    named: BusStop[];
    place?: NamedPlace;
    /** Several places fit equally well ("mayor": Plaza Mayor, Calle Mayor): offer each one's nearest stop. */
    tied?: NamedPlace[];
}

/** What people say for "here" in "la parada más cercana a {street}". */
const HERE = /^(a )?(mi|mí|aqui|aquí|aca|acá|casa|mi casa|donde estoy|mi ubicacion|mi ubicación|mi posicion|mi posición|este sitio)$/i;

function randomStop(): number {
    return Math.floor(Math.random() * 250) + 1;
}

export class Handlers {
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
                if (slotName !== 'stopNumber') {
                    // Alexa+ adds slots this model does not use (a city, a time of day).
                    // Marking them NO downgrades a request we can answer to MAYBE, and the
                    // router then skips the skill. They do not change the verdict.
                    slotResults[slotName] = { canUnderstand: 'YES', canFulfill: 'YES' };
                    continue;
                }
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
                    return await this.returnInfoResponse(handlerInput, String(stopInfo));
                }

                // No stop saved yet: ask for it and keep the session open so the user can
                // simply answer with a number ("la 199").
                const example = randomStop();
                const speechText = `Bienvenido a Bus Salamanca. Todavía no tienes una parada favorita. ${OFFER_HELP} ` +
                    `Si ya sabes el número, di parada ${example}. Los números están en el poste y en ${WEB_URL}.`;
                const reprompt = `Puedes decir mis paradas favoritas, paradas cercanas, una calle, o parada ${example}.`;

                this.setPending(handlerInput, 'check');

                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    subtitle: "No hay parada configurada",
                    mainText: speechText,
                    hint: `Prueba "Alexa, guarda la parada ${example}".`,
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

            if (n === null) {
                const example = randomStop();
                const speechText = `No he entendido el número de parada. ¿Qué parada quieres consultar? Por ejemplo, di: parada ${example}.`;
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    mainText: speechText,
                    hint: `Prueba "consulta la parada ${example}".`,
                    reprompt: speechText,
                });
            }

            return await this.returnInfoResponse(handlerInput, String(n));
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

            if (!stopInfo) {
                const example = randomStop();
                const speechText = `No tienes ninguna parada guardada. Dime "guarda la parada ${example}" y la recordaré para informarte cada vez que abras Bus Salamanca.`;
                this.setPending(handlerInput, 'save');
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca",
                    subtitle: "Sin parada guardada",
                    mainText: speechText,
                    hint: `Prueba "guarda la parada ${example}".`,
                    reprompt: `¿Qué número de parada quieres guardar?`,
                });
            }

            let addressText = '';
            try {
                const stopName = await arrivalsService.getStopName(Number(stopInfo));
                if (stopName) addressText = ` Está en ${spokenStopName(stopName)}.`;
            } catch (err) {
                console.error('Error fetching stop details:', err);
            }
            const speechText = `Tu parada guardada es la número ${stopInfo}.${addressText}`;

            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: "Parada guardada " + stopInfo,
                mainText: speechText,
                hint: "Prueba \"Alexa, ¿cuándo llega el autobús?\".",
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
            if (!favorites.length) {
                const example = randomStop();
                const speechText = `No tienes paradas favoritas guardadas. Di "guarda la parada ${example}" y la recordaré. `
                    + `Si no sabes el número, dime una calle, por ejemplo "paradas de Gran Vía", o di "paradas cercanas".`;
                this.setPending(handlerInput, 'save');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Sin favoritas',
                    mainText: speechText,
                    hint: `Prueba "guarda la parada ${example}".`,
                    reprompt: '¿Qué parada quieres guardar, o qué calle busco?',
                });
            }

            const named = await this.nameStops(favorites);
            const list = this.joinSpoken(named.map(s => `la ${s.number}${s.name ? ', ' + spokenStopName(s.name) : ''}`));
            const speechText = favorites.length === 1
                ? `Tu parada favorita es ${list}. ¿Te digo los autobuses? Di el número, o pide paradas cercanas, o una calle.`
                : `Tus paradas favoritas son ${list}. ¿Te digo los autobuses de alguna? Di el número, o pide paradas cercanas, o una calle.`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: favorites.length === 1 ? 'Parada favorita' : 'Paradas favoritas',
                mainText: speechText,
                hint: 'Prueba "paradas cercanas".',
                reprompt: 'Di el número de la parada, "paradas cercanas", o una calle.',
                screenText: 'Toca una parada para ver sus autobuses, o di su número.',
                choices: named.map(s => ({ id: String(s.number), label: s.name ? expandStopName(s.name) : `Parada ${s.number}` })),
            });
        }
    };

    /** "qué paradas tengo cerca" — uses the device location, and asks for it the first time. */
    public NearbyStopsIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'NearbyStopsIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const where = this.readLocation(handlerInput);
            if (where === 'denied' || where === 'missing') {
                // No coordinates, which is always the case on an Echo: use the device's address.
                const address = await fetchDeviceAddress(handlerInput.requestEnvelope);
                if (address && address !== 'denied') {
                    return await this.streetStopsResponse(handlerInput, address);
                }
                const speechText = where === 'denied' || address === 'denied'
                    ? 'No tengo permiso para ver dónde estás. Activa la dirección del dispositivo o la localización en la tarjeta de la app de Alexa. '
                        + 'Mientras tanto puedo buscar por una calle: di, por ejemplo, "paradas de Gran Vía".'
                    : 'Para decirte las paradas cercanas necesito la dirección de este dispositivo o tu ubicación. '
                        + 'Acepta el permiso en la tarjeta de la app de Alexa. Si lo prefieres, dime una calle, por ejemplo "paradas de Gran Vía".';
                this.setPending(handlerInput, 'check');
                return handlerInput.responseBuilder
                    .speak(speechText)
                    .reprompt('Dime una calle, o el número de una parada.')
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
                const speechText = 'No veo paradas urbanas a menos de setecientos metros. Dime una calle, por ejemplo "paradas de Gran Vía", o el número del poste.';
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Sin paradas cerca',
                    mainText: speechText,
                    hint: 'Prueba "paradas de Gran Vía".',
                    reprompt: '¿Qué calle busco, o qué número de parada?',
                });
            }

            const list = this.joinSpoken(near.map(n => `la ${n.stop.id}, ${spokenStopName(n.stop.name)}, ${distancePhrase(n.meters)}`));
            const speechText = `Las paradas más cercanas son ${list}. Di el número de la que quieras y te digo los autobuses.`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: 'Paradas cercanas',
                mainText: speechText,
                hint: `Prueba "parada ${near[0].stop.id}".`,
                reprompt: `Di el número, por ejemplo ${near[0].stop.id}.`,
                screenText: 'Toca una parada para ver sus autobuses, o di su número.',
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
            const said = this.getSlotText(handlerInput, 'street');
            if (said && HERE.test(said.trim())) return await this.NearbyStopsIntentHandler.handle(handlerInput);
            const type = STREET_INTENT_TYPE[Alexa.getIntentName(handlerInput.requestEnvelope)] ?? '';
            const query = said && said !== '?' && type && !normalise(said).startsWith(type) ? `${type} ${said}` : said;
            if (!query || query === '?') {
                const speechText = '¿De qué calle o plaza busco la parada? Por ejemplo, di "paradas de Gran Vía".';
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Buscar por calle',
                    mainText: speechText,
                    hint: 'Prueba "paradas de Gran Vía".',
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
                const speechText = `No encuentro paradas de Salamanca en "${query}". Prueba con otra calle, o dime el número del poste.`;
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Sin resultados',
                    mainText: speechText,
                    hint: 'Prueba "consulta la parada 199".',
                    reprompt: '¿Qué calle busco, o qué número de parada?',
                });
            }
            if (matches.length === 1) {
                return await this.returnInfoResponse(handlerInput, String(matches[0].id));
            }
            const list = this.joinSpoken(matches.map(s => `la ${s.id}, ${spokenStopName(s.name)}`));
            const speechText = `En "${query}" hay varias paradas: ${list}. Di el número de la que quieras.`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: 'Paradas en ' + query,
                mainText: speechText,
                hint: `Prueba "parada ${matches[0].id}".`,
                reprompt: `Di el número, por ejemplo ${matches[0].id}.`,
                screenText: 'Toca una parada para ver sus autobuses, o di su número.',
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
                const speechText = 'No he entendido el número de parada. ¿Qué número de parada quieres guardar?';
                this.setPending(handlerInput, 'save');
                return handlerInput.responseBuilder
                    .speak(speechText)
                    .reprompt(speechText)
                    .getResponse();
            }

            return await this.saveStopResponse(handlerInput, n);
        }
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
                const speechText = 'No he entendido el número de parada. ¿Puedes repetirlo?';
                return handlerInput.responseBuilder.speak(speechText).reprompt(speechText).getResponse();
            }

            if (attrs.pendingAction === 'save') {
                return await this.saveStopResponse(handlerInput, n);
            }
            return await this.returnInfoResponse(handlerInput, String(n));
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
            const speechText = 'Puedo consultar los próximos autobuses de Salamanca y ayudarte a elegir la parada. '
                + OFFER_HELP + ' '
                + 'Para recordarla, di "guarda la parada 199". '
                + (mapScreen(handlerInput.requestEnvelope) ? 'En esta pantalla también puedo enseñarte el mapa con los autobuses en directo: di "muéstrame el mapa" o "mapa de la línea 4". ' : '')
                + `Los números están en el poste y en ${WEB_URL}. ¿Qué quieres hacer?`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: "Ayuda",
                mainText: speechText,
                hint: "Prueba \"paradas de Gran Vía\".",
                reprompt: 'Di "mis paradas favoritas", "paradas cercanas", una calle, o un número de parada.',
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

    /** "sí" while we asked something → re-run the launch flow; "no" → goodbye. */
    public YesNoIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean => {
            if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            return name === 'AMAZON.YesIntent' || name === 'AMAZON.NoIntent';
        },
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const name = Alexa.getIntentName(handlerInput.requestEnvelope);
            if (name === 'AMAZON.NoIntent') return this.CancelAndStopIntentHandler.handle(handlerInput) as Response;
            const speechText = '¿Qué número de parada quieres consultar?';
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
            const speechText = 'Lo siento, eso no lo sé hacer. Puedo consultar los próximos autobuses de una parada de Salamanca, '
                + 'decirte tus favoritas, las que tienes cerca, o buscar una por una calle. '
                + 'Di, por ejemplo, "consulta la parada 199", "mis paradas favoritas" o "paradas de Gran Vía".';
            this.setPending(handlerInput, 'check');
            return handlerInput.responseBuilder
                .speak(speechText)
                .reprompt('¿Qué número de parada quieres consultar?')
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
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: "Hasta pronto",
                mainText: "¡Adiós! Espero que llegues a tiempo al autobús.",
                hint: "Prueba \"Alexa, abre Bus Salamanca\".",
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
            }
            return handlerInput.responseBuilder.getResponse();
        }
    };

    /** The live map of a line, or of every bus; `backStop` adds a button back to that stop. */
    private async showMap(handlerInput: HandlerInput, line?: string, backStop?: number): Promise<Response> {
        const screen = mapScreen(handlerInput.requestEnvelope);
        if (!screen) {
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: "Mapa en directo",
                mainText: `El mapa con los autobuses en directo se ve en los Echo con pantalla, como el Echo Show, y en ${WEB_URL}. `
                    + 'Aquí puedo decirte cuándo llega el autobús: di "parada" y el número.',
                hint: 'Prueba "consulta la parada 199".',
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
                    subtitle: `Línea ${line}`,
                    mainText: `No encuentro la línea ${line} en los autobuses urbanos de Salamanca.`,
                    hint: 'Prueba "muéstrame el mapa".',
                    endSession: true,
                });
            }
            console.error('[map] scene failed:', error);
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca - Servicio no disponible",
                subtitle: "Mapa en directo",
                mainText: 'Ahora mismo no puedo cargar el mapa de los autobuses. Vuelve a intentarlo en unos minutos.',
                hint: 'Prueba "consulta la parada 199".',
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
            title: line ? `Línea ${line}` : 'Autobuses en directo',
            subtitle: line ? 'Recorrido y autobuses en directo' : 'Toda la red de Salamanca',
            count,
            imageUrl: PUBLIC_WEB_URL + scene.image,
            attribution: scene.attribution,
            map,
            actions: [
                ...(backStop !== undefined ? [{ label: `‹ Parada ${backStop}`, args: [TOUCH_OPEN_STOP, String(backStop)] }] : []),
                ...(line ? [{ label: 'Toda la red', args: [TOUCH_OPEN_CITY, backStop !== undefined ? String(backStop) : ''] }] : []),
            ],
        });
        mapStore.put(Alexa.getDeviceId(handlerInput.requestEnvelope), map);

        const howMany = count === 0
            ? 'Ahora mismo no hay autobuses circulando.'
            : count === 1 ? 'Ahora hay un autobús circulando.' : `Ahora hay ${count} autobuses circulando.`;
        const speech = line ? `Este es el recorrido de la línea ${line}. ${howMany}` : `Este es el mapa de los autobuses en directo. ${howMany}`;
        return this.liveMapResponse(handlerInput, directive, speech, line ? `Bus Salamanca - Línea ${line}` : 'Bus Salamanca - Mapa');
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

            const commands: any[] = [];
            // A failed refresh changes nothing on screen: the buses stay put until the next one.
            if (vehicles) {
                const update = known ? updateSlots(map.slots, vehicles) : resetSlots(map.pool, vehicles);
                map.slots = update.slots;
                commands.push(...update.commands);
                if (map.kind !== 'stop') commands.push(...countCommands(vehicles.length));
            }
            if (arrivals) commands.push(...arrivalRowCommands(map.rows!, arrivalRows(arrivals)));

            if (vehicles || known) {
                if (keepGoing) mapStore.put(deviceId, map); else mapStore.drop(map.gen);
            }
            handlerInput.responseBuilder.addDirective(tickDirective(commands, keepGoing, map) as Directive);
            if (!keepGoing) handlerInput.responseBuilder.withShouldEndSession(true);
            return handlerInput.responseBuilder.getResponse();
        }
    };

    public WidgetInstalledHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            handlerInput.requestEnvelope.request.type === 'Alexa.DataStore.PackageManager.UsagesInstalled',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const packageId = (handlerInput.requestEnvelope.request as any).payload?.packageId ?? WIDGET_PACKAGE_ID;
            const deviceId = Alexa.getDeviceId(handlerInput.requestEnvelope);
            const userId = Alexa.getUserId(handlerInput.requestEnvelope);

            if (deviceId && userId) {
                await this.storageService.addWidgetDevice(deviceId, userId, packageId);
                console.log(`[widget] installed packageId=${packageId} device=${deviceId}`);
            } else {
                console.warn(`[widget] UsagesInstalled without deviceId/userId, cannot track`);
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
                || type === 'Alexa.DataStore.PackageManager.InstallationError'
                || type === 'Alexa.DataStore.PackageManager.UpdateRequest';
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
        const line = String(address.addressLine1 ?? '').trim();
        const street = streetOnly(line);
        const city = normalise(String(address.city ?? ''));
        if (city && city !== 'salamanca' && !isSalamancaPostcode(address.postalCode)) {
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: 'Fuera de Salamanca',
                mainText: 'La dirección de este dispositivo no está en Salamanca capital, y los autobuses urbanos no llegan ahí. '
                    + 'Dime una calle de Salamanca, por ejemplo "paradas de Gran Vía", o el número de una parada.',
                hint: 'Prueba "paradas de Gran Vía".',
                reprompt: '¿Qué calle busco, o qué número de parada?',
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
                subtitle: 'Paradas cercanas',
                mainText: `No encuentro paradas en tu calle, ${street}. Dime una calle cercana, por ejemplo "paradas de Gran Vía", o el número del poste.`,
                hint: 'Prueba "paradas de Gran Vía".',
                reprompt: '¿Qué calle busco, o qué número de parada?',
            });
        }
        const list = this.joinSpoken(onStreet.map(s => `la ${s.stop.id}, ${spokenStopName(s.stop.name)}`));
        const speechText = onStreet.length === 1
            ? `En tu calle está la parada ${onStreet[0]!.stop.id}, ${spokenStopName(onStreet[0]!.stop.name)}. Di "parada ${onStreet[0]!.stop.id}" y te digo los autobuses.`
            : `En tu calle están ${list}. Di el número de la que quieras y te digo los autobuses.`;
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: 'Paradas en tu calle',
            mainText: speechText,
            hint: `Prueba "parada ${onStreet[0]!.stop.id}".`,
            reprompt: `Di el número, por ejemplo ${onStreet[0]!.stop.id}.`,
            screenText: 'Toca una parada para ver sus autobuses, o di su número.',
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
        const list = this.joinSpoken(near.map(n => `la ${n.id}, ${spokenStopName(n.name)}, ${distancePhrase(n.meters)}`));
        const where = yourStreet ? `tu calle, ${place.name},` : place.name;
        const speechText = near.length === 1
            ? `La parada más cercana a ${where} es ${list}. Di el número y te digo los autobuses.`
            : `Las paradas más cercanas a ${where} son ${list}. Di el número de la que quieras y te digo los autobuses.`;
        this.setPending(handlerInput, 'check');
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: `Cerca de ${place.name}`,
            mainText: speechText,
            hint: `Prueba "parada ${near[0]!.id}".`,
            reprompt: `Di el número, por ejemplo ${near[0]!.id}.`,
            screenText: `Paradas más cercanas a ${place.name}: toca una para ver sus autobuses.`,
            choices: near.map(n => ({ id: String(n.id), label: expandStopName(n.name), detail: `a ${n.meters} m` })),
        });
    }

    /** "mayor": Plaza Mayor and Calle Mayor fit as well. The nearest stop of each, named by its place. */
    private tiedPlacesResponse(handlerInput: HandlerInput, query: string, places: NamedPlace[]): Response {
        const options = places.map(p => ({ place: p.name, stop: p.stops[0]! }));
        const list = this.joinSpoken(options.map(o =>
            `cerca de ${o.place}, la ${o.stop.id}, ${spokenStopName(o.stop.name)}, ${distancePhrase(o.stop.meters)}`));
        const speechText = `Hay varios sitios que se llaman "${query}": ${list}. Di el número de la que quieras, o dime la calle completa.`;
        this.setPending(handlerInput, 'check');
        return APLUtils.cardForText(handlerInput, {
            title: 'Bus Salamanca',
            subtitle: `Varios sitios: ${query}`,
            mainText: speechText,
            hint: `Prueba "parada ${options[0]!.stop.id}".`,
            reprompt: `Di el número, por ejemplo ${options[0]!.stop.id}, o la calle completa.`,
            screenText: `Hay varios sitios que se llaman "${query}". Toca la parada del que buscas.`,
            choices: options.map(o => ({ id: String(o.stop.id), label: expandStopName(o.stop.name), detail: `${o.place} · a ${o.stop.meters} m` })),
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

    private joinSpoken(parts: string[]): string {
        if (parts.length <= 1) return parts[0] ?? '';
        return `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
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

    private setPending(handlerInput: HandlerInput, action: PendingAction) {
        const attrs = handlerInput.attributesManager.getSessionAttributes<SessionAttrs>();
        attrs.pendingAction = action;
        handlerInput.attributesManager.setSessionAttributes(attrs);
    }

    private errorResponse(handlerInput: HandlerInput): Response {
        return handlerInput.responseBuilder
            .speak('Lo siento, ha ocurrido un problema al consultar los autobuses. Inténtalo de nuevo en unos segundos.')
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
            return handlerInput.responseBuilder.speak('No he podido guardar la parada. Inténtalo de nuevo.').getResponse();
        }
        return handlerInput.responseBuilder
            .speak(`Guardada. La parada ${stopNumber} está en tus favoritas.`)
            .addDirective({
                type: 'Alexa.Presentation.APL.ExecuteCommands',
                token: MAP_TOKEN,
                commands: [{ type: 'SetValue', componentId: 'saveLabel', property: 'text', value: '✓ Guardada' }],
            } as Directive)
            .getResponse();
    }

    private async saveStopResponse(handlerInput: HandlerInput, stopNumber: number): Promise<Response> {
        const userId = Alexa.getUserId(handlerInput.requestEnvelope);
        try {
            await this.storageService.saveStop(userId, stopNumber);
        } catch (error) {
            console.error('Storage save error:', error);
            return handlerInput.responseBuilder
                .speak('Ha ocurrido un error al guardar la parada. Inténtalo de nuevo.')
                .withShouldEndSession(true)
                .getResponse();
        }

        let addressText = '';
        try {
            const stopName = await arrivalsService.getStopName(stopNumber);
            if (stopName) addressText = `, ${spokenStopName(stopName)}`;
        } catch { /* best effort */ }

        return APLUtils.cardForText(handlerInput, {
            title: "Bus Salamanca",
            subtitle: `Parada ${stopNumber} guardada`,
            mainText: `He guardado la parada ${stopNumber}${addressText}. A partir de ahora, con decir "Alexa, abre Bus Salamanca" te diré los próximos autobuses de esa parada.`,
            hint: "Prueba \"Alexa, abre Bus Salamanca\".",
            endSession: true,
        });
    }

    private async returnInfoResponse(handlerInput: HandlerInput, stopInfo: string): Promise<Response> {
        try {
            console.debug('returnInfoResponse - stopInfo', stopInfo);
            // On an Echo Show the map is fetched alongside the arrivals, not after them.
            const screen = mapScreen(handlerInput.requestEnvelope);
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
                    title: "Bus Salamanca - Servicio no disponible",
                    subtitle: "No se puede consultar",
                    mainText: SERVICE_UNAVAILABLE,
                    hint: "Vuelve a intentarlo en unos minutos.",
                    endSession: true,
                });
            }

            if (report.arrivals.length === 0 && report.known === false) {
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca - Parada " + stopInfo,
                    subtitle: "Parada desconocida",
                    mainText: `No encuentro la parada ${stopInfo} en los autobuses urbanos de Salamanca. El número está en el poste de la parada.`,
                    hint: "Prueba \"consulta la parada 199\".",
                    endSession: true,
                });
            }

            const intro = report.stopName
                ? `Parada ${stopInfo}, ${spokenStopName(report.stopName)}. `
                : `Parada ${stopInfo}. `;
            const spoken = report.arrivals.slice(0, SPOKEN_ARRIVALS);
            const linesText = report.arrivals.length
                ? [arrivalsSentence(spoken, SPOKEN_ARRIVALS), doubtSentence(spoken), closuresSentence(spoken)].filter(Boolean).join(' ')
                : 'Ahora mismo no hay autobuses previstos.';

            // Echo Show: the stop and its arrivals beside a live map of the buses coming.
            const scene = screen ? await scenePromise : null;
            if (screen && scene) {
                return this.stopMapResponse(handlerInput, screen, scene, Number(stopInfo), report.stopName, report.arrivals, intro + linesText);
            }

            if (report.arrivals.length === 0) {
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca - Parada " + stopInfo,
                    subtitle: "Sin autobuses previstos",
                    mainText: `Ahora mismo no hay autobuses previstos para la parada ${stopInfo}${report.stopName ? ', ' + spokenStopName(report.stopName) : ''}.`,
                    hint: "Prueba \"consulta la parada 199\".",
                    endSession: true,
                });
            }

            if (Alexa.getSupportedInterfaces(handlerInput.requestEnvelope)['Alexa.Presentation.APL']) {
                handlerInput.responseBuilder.addDirective(
                    APLUtils.createDirectivePayload(stopInfo, expandStopName(report.stopName), report.arrivals.slice(0, 6).map(a => ({
                        line: a.lineId,
                        minutesRemaining: a.minutesRemaining,
                        ...rowTiming(a),
                    })))
                );
            }

            return handlerInput.responseBuilder
                .speak(intro + linesText)
                .withStandardCard("Bus Salamanca - Parada " + stopInfo, linesText, CARD_IMAGE_SMALL, CARD_IMAGE_LARGE)
                .withShouldEndSession(true)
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
            arrivals: arrivalRows(arrivals),
            imageUrl: PUBLIC_WEB_URL + scene.image,
            attribution: scene.attribution,
            map,
        });
        mapStore.put(Alexa.getDeviceId(handlerInput.requestEnvelope), map);
        return this.liveMapResponse(handlerInput, directive, speech, `Bus Salamanca - Parada ${stopNumber}`);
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
            .withStandardCard(cardTitle, speech, CARD_IMAGE_SMALL, CARD_IMAGE_LARGE)
            .getResponse();
    }

}
