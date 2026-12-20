import { HandlerInput, RequestHandler, RequestInterceptor, ResponseInterceptor } from 'ask-sdk-core';
import { Response, canfulfill } from 'ask-sdk-model';
import * as Alexa from 'ask-sdk-core';
import { SERVICE_UNAVAILABLE } from '../services/BusService.js';
import { arrivalsService } from '../services/ArrivalsService.js';
import { arrivalsSentence, closuresSentence, whenShort } from '../utils/ArrivalSpeech.js';
import { IStorageService } from '../services/StorageService.js';
import { APLUtils } from '../utils/APLUtils.js';
import { parseStopNumber } from '../utils/StopNumberParser.js';
import { distancePhrase, nearbyStops, searchStops } from '../utils/stopSearch.js';
import { BusStop } from '../services/WebApiClient.js';
import { WIDGET_PACKAGE_ID } from '../services/WidgetRefresher.js';

/** At most this many buses are read out: a short answer Alexa can say in one breath. */
const SPOKEN_ARRIVALS = 4;

const CARD_IMAGE_SMALL = "https://m.media-amazon.com/images/I/41E21ldSofL.png";
const CARD_IMAGE_LARGE = "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png";
const WEB_URL = "bussalamanca.juanman.tech";

/** Intents that carry a stopNumber slot and that we can fulfil name-free (CanFulfillIntentRequest). */
const FULFILLABLE_INTENTS = new Set([
    'CheckAnyStopIntent', 'AddStopIntent', 'CheckStopIntent', 'CheckMyStopIntent', 'StopNumberOnlyIntent',
    'ListFavoritesIntent', 'NearbyStopsIntent', 'SearchStreetIntent',
]);

/** Asked once, on the device, so "paradas cercanas" can use the phone or the Echo's location. */
const GEO_PERMISSION = 'alexa::devices:all:geolocation:read';

/** How far "cerca" reaches, and how many stops to read out. */
const NEARBY_MAX_METERS = 700;
const NEARBY_LIMIT = 3;

const OFFER_HELP = 'Puedo decirte tus paradas favoritas, las que tienes cerca, o buscar una por una calle. '
    + 'Di "mis paradas favoritas", "paradas cercanas", o "paradas de la calle Toro".';

type PendingAction = 'check' | 'save';

interface SessionAttrs {
    lastSpeech?: string;
    pendingAction?: PendingAction;
}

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
            const intent = req.type === 'IntentRequest' ? ` intent=${req.intent.name} slots=${JSON.stringify(req.intent.slots ?? {})}` : '';
            console.log(`[REQ] type=${req.type} locale=${(req as any).locale ?? '-'}${intent}`);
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
                if (stopName) addressText = ` Está en ${stopName}.`;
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
                    + `Si no sabes el número, dime una calle, por ejemplo "paradas de la calle Toro", o di "paradas cercanas".`;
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
            const list = this.joinSpoken(named.map(s => `la ${s.number}${s.name ? ', ' + s.name : ''}`));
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
                const speechText = where === 'denied'
                    ? 'No tengo permiso para ver dónde estás. Activa la localización en la tarjeta de la app de Alexa. '
                        + 'Mientras tanto puedo buscar por una calle: di, por ejemplo, "paradas de la calle Toro".'
                    : 'Para decirte las paradas cercanas necesito tu ubicación. Acepta el permiso en la tarjeta de la app de Alexa. '
                        + 'Si lo prefieres, dime una calle, por ejemplo "paradas de la calle Toro".';
                this.setPending(handlerInput, 'check');
                return handlerInput.responseBuilder
                    .speak(speechText)
                    .reprompt('Dime una calle, o el número de una parada.')
                    .withAskForPermissionsConsentCard([GEO_PERMISSION])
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
                const speechText = 'No veo paradas urbanas a menos de setecientos metros. Dime una calle, por ejemplo "paradas de la calle Toro", o el número del poste.';
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Sin paradas cerca',
                    mainText: speechText,
                    hint: 'Prueba "paradas de la calle Toro".',
                    reprompt: '¿Qué calle busco, o qué número de parada?',
                });
            }

            const list = this.joinSpoken(near.map(n => `la ${n.stop.id}, ${n.stop.name}, ${distancePhrase(n.meters)}`));
            const speechText = `Las paradas más cercanas son ${list}. Di el número de la que quieras y te digo los autobuses.`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: 'Paradas cercanas',
                mainText: speechText,
                hint: `Prueba "parada ${near[0].stop.id}".`,
                reprompt: `Di el número, por ejemplo ${near[0].stop.id}.`,
            });
        }
    };

    /** "paradas de la calle Toro" */
    public SearchStreetIntentHandler: RequestHandler = {
        canHandle: (handlerInput: HandlerInput): boolean =>
            Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
            && Alexa.getIntentName(handlerInput.requestEnvelope) === 'SearchStreetIntent',
        handle: async (handlerInput: HandlerInput): Promise<Response> => {
            const query = this.getSlotText(handlerInput, 'street');
            if (!query || query === '?') {
                const speechText = '¿De qué calle o plaza busco la parada? Por ejemplo, di "paradas de la calle Toro".';
                this.setPending(handlerInput, 'check');
                return APLUtils.cardForText(handlerInput, {
                    title: 'Bus Salamanca',
                    subtitle: 'Buscar por calle',
                    mainText: speechText,
                    hint: 'Prueba "paradas de la calle Toro".',
                    reprompt: speechText,
                });
            }

            let stops: BusStop[];
            try {
                stops = await arrivalsService.web.getStops();
            } catch (error) {
                console.error('street catalogue', error);
                return this.errorResponse(handlerInput);
            }
            const matches = searchStops(stops, query, 3);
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
            const list = this.joinSpoken(matches.map(s => `la ${s.id}, ${s.name}`));
            const speechText = `En "${query}" hay varias paradas: ${list}. Di el número de la que quieras.`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: 'Bus Salamanca',
                subtitle: 'Paradas en ' + query,
                mainText: speechText,
                hint: `Prueba "parada ${matches[0].id}".`,
                reprompt: `Di el número, por ejemplo ${matches[0].id}.`,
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
                + `Los números están en el poste y en ${WEB_URL}. ¿Qué quieres hacer?`;
            this.setPending(handlerInput, 'check');
            return APLUtils.cardForText(handlerInput, {
                title: "Bus Salamanca",
                subtitle: "Ayuda",
                mainText: speechText,
                hint: "Prueba \"paradas de la calle Toro\".",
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
                + 'Di, por ejemplo, "consulta la parada 199", "mis paradas favoritas" o "paradas de la calle Toro".';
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
            if (stopName) addressText = ` (${stopName})`;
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

            if (report.arrivals.length === 0) {
                return APLUtils.cardForText(handlerInput, {
                    title: "Bus Salamanca - Parada " + stopInfo,
                    subtitle: "Sin autobuses previstos",
                    mainText: `Ahora mismo no hay autobuses previstos para la parada ${stopInfo}${report.stopName ? ', ' + report.stopName : ''}.`,
                    hint: "Prueba \"consulta la parada 199\".",
                    endSession: true,
                });
            }

            if (Alexa.getSupportedInterfaces(handlerInput.requestEnvelope)['Alexa.Presentation.APL']) {
                handlerInput.responseBuilder.addDirective(
                    APLUtils.createDirectivePayload(stopInfo, report.stopName, report.arrivals.slice(0, 6).map(a => ({
                        line: a.lineId,
                        minutesRemaining: a.minutesRemaining,
                        when: whenShort(a),
                    })))
                );
            }

            const intro = report.stopName
                ? `Parada ${stopInfo}, ${report.stopName}. `
                : `Parada ${stopInfo}. `;
            const spoken = report.arrivals.slice(0, SPOKEN_ARRIVALS);
            const linesText = [arrivalsSentence(spoken, SPOKEN_ARRIVALS), closuresSentence(spoken)].filter(Boolean).join(' ');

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
}
