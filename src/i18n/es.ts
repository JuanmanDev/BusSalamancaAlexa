/**
 * Everything the skill says or draws, in Spanish. The other languages have the same shape
 * (`Messages`), so a missing text is a type error.
 */
import { SERVICE_UNAVAILABLE } from '../services/BusService.js';

const list = (parts: string[], and: string) =>
    parts.length <= 1 ? parts[0] ?? '' : `${parts.slice(0, -1).join(', ')} ${and} ${parts.at(-1)}`;

export const es = {
    /** Stop and street names are Spanish; other languages mark them so they are read as such. */
    place: (name: string): string => name,
    join: (parts: string[]): string => list(parts, 'y'),
    distance(meters: number): string {
        if (meters < 950) return `a ${Math.max(10, Math.round(meters / 10) * 10)} metros`;
        const km = meters / 1000;
        return `a ${(km < 10 ? km.toFixed(1) : String(Math.round(km))).replace('.', ',')} kilómetros`;
    },

    // --- arrivals -------------------------------------------------------
    unconfirmed: 'sin confirmar',
    arriving: 'está llegando',
    /** Said once in a list: "línea 9 llega en 2 minutos, línea 14 en 10". */
    arrives: 'llega',
    mightArrive: 'podría llegar',
    inAWhile: 'en unos minutos',
    lessThan: (max: number) => `en menos de ${max} minutos`,
    between: (low: number, high: number) => `en ${low} a ${high} minutos`,
    inMinutes: (n: number, approximate: boolean) =>
        `en ${approximate ? (n === 1 ? 'más o menos ' : 'unos ') : ''}${n} ${n === 1 ? 'minuto' : 'minutos'}`,
    shortArriving: 'llegando',
    shortLessThan: (max: number) => `menos de ${max} min`,
    shortBetween: (low: number, high: number) => `${low} a ${high} min`,
    shortMinutes: (n: number, approximate: boolean) => `${approximate ? 'unos ' : ''}${n} min`,
    lineLabel: (line: string) => `línea ${line}`,
    atMyStop: (name: string) => `En ${name}, `,
    nextBus: (phrase: string) => `El siguiente ${phrase}.`,
    near: (distance: string) => `Ya está cerca, ${distance}.`,
    away: (distance: string) => `Está ${distance}.`,
    far: (distance: string) => `Todavía está lejos, ${distance}.`,
    mayNotCome: (lines: string[]) => lines.length === 1 ? `La línea ${lines[0]} puede no pasar.` : `Las líneas ${list(lines, 'y')} pueden no pasar.`,
    diversions: (lines: string[]) => `Puede haber desvíos en ${lines.length === 1 ? 'la línea' : 'las líneas'} ${list(lines, 'y')}.`,
    moreLines: (lines: string[]) => lines.length === 1 ? `También viene la línea ${lines[0]}.` : `También vienen las líneas ${list(lines, 'y')}.`,
    offerLines: (count: number): string => count === 1 ? '¿Te la digo?' : '¿Te digo alguna?',
    offerLinesReprompt: (line: string) => `Di el número de una línea, por ejemplo ${line}, o di sí para oír el resto.`,
    closures(streets: string[]): string {
        if (streets.length === 1) return `Hay un corte de tráfico en ${streets[0]}: puede haber desvíos.`;
        const more = streets.length > 2 ? ` y ${streets.length - 2} más` : '';
        return `Hay cortes de tráfico en ${streets.slice(0, 2).join(' y ')}${more}: puede haber desvíos.`;
    },
    doubtful(lines: string[]): string {
        const one = lines.length === 1;
        return `Ojo con ${one ? 'la línea' : 'las líneas'} ${list(lines, 'y')}: la hora oficial no cuadra con la posición ${one ? 'del autobús' : 'de los autobuses'}, así que es un cálculo aproximado.`;
    },
    lost: (lines: string[]) => lines.length === 1
        ? `La línea ${lines[0]} ha desaparecido de la lista oficial sin que la hayamos visto llegar: puede tardar más o no pasar.`
        : `Las líneas ${list(lines, 'y')} han desaparecido de la lista oficial sin que las hayamos visto llegar: pueden tardar más o no pasar.`,

    // --- conversation ---------------------------------------------------
    offerHelp: 'Puedo decirte tus paradas favoritas, las que tienes cerca, o buscar una por una calle. '
        + 'Di "mis paradas favoritas", "paradas cercanas", o "paradas de Gran Vía".',
    launchNoStop: (offer: string, example: number, url: string) =>
        `Bienvenido a Bus Salamanca. Todavía no tienes una parada favorita. ${offer} ` +
        `Si ya sabes el número, di parada ${example}. Los números están en el poste y en ${url}.`,
    launchReprompt: (example: number) => `Puedes decir mis paradas favoritas, paradas cercanas, una calle, o parada ${example}.`,
    noStopSubtitle: 'No hay parada configurada',
    hintSaveAlexa: (n: number) => `Prueba "Alexa, guarda la parada ${n}".`,
    badNumberAsk: (n: number) => `No he entendido el número de parada. ¿Qué parada quieres consultar? Por ejemplo, di: parada ${n}.`,
    hintCheck: (n: number | string) => `Prueba "consulta la parada ${n}".`,
    myStopNone: (n: number) => `No tienes ninguna parada guardada. Dime "guarda la parada ${n}" y la recordaré para informarte cada vez que abras Bus Salamanca.`,
    noSavedSubtitle: 'Sin parada guardada',
    hintSave: (n: number) => `Prueba "guarda la parada ${n}".`,
    whichSave: '¿Qué número de parada quieres guardar?',
    stopIsIn: (name: string) => ` Está en ${name}.`,
    myStopIs: (n: number | string, where: string) => `Tu parada guardada es la número ${n}.${where}`,
    savedStopSubtitle: (n: number | string) => `Parada guardada ${n}`,
    hintWhenBus: 'Prueba "Alexa, ¿cuándo llega el autobús?".',
    noFavorites: (n: number) => `No tienes paradas favoritas guardadas. Di "guarda la parada ${n}" y la recordaré. `
        + `Si no sabes el número, dime una calle, por ejemplo "paradas de Gran Vía", o di "paradas cercanas".`,
    noFavoritesSubtitle: 'Sin favoritas',
    noFavoritesReprompt: '¿Qué parada quieres guardar, o qué calle busco?',
    favoriteItem: (n: number, name: string) => `la ${n}${name ? ', ' + name : ''}`,
    favorites: (items: string, count: number) => count === 1
        ? `Tu parada favorita es ${items}. ¿Te digo los autobuses? Di el número, o pide paradas cercanas, o una calle.`
        : `Tus paradas favoritas son ${items}. ¿Te digo los autobuses de alguna? Di el número, o pide paradas cercanas, o una calle.`,
    favoritesSubtitle: (count: number): string => count === 1 ? 'Parada favorita' : 'Paradas favoritas',
    hintNearby: 'Prueba "paradas cercanas".',
    favoritesReprompt: 'Di el número de la parada, "paradas cercanas", o una calle.',
    touchStop: 'Toca una parada para ver sus autobuses, o di su número.',
    stopLabel: (n: number | string) => `Parada ${n}`,
    locationDenied: 'No tengo permiso para ver dónde estás. Activa la dirección del dispositivo o la localización en la tarjeta de la app de Alexa. '
        + 'Mientras tanto puedo buscar por una calle: di, por ejemplo, "paradas de Gran Vía".',
    locationNeeded: 'Para decirte las paradas cercanas necesito la dirección de este dispositivo o tu ubicación. '
        + 'Acepta el permiso en la tarjeta de la app de Alexa. Si lo prefieres, dime una calle, por ejemplo "paradas de Gran Vía".',
    streetOrStopReprompt: 'Dime una calle, o el número de una parada.',
    noNearby: 'No veo paradas urbanas a menos de setecientos metros. Dime una calle, por ejemplo "paradas de Gran Vía", o el número del poste.',
    noNearbySubtitle: 'Sin paradas cerca',
    hintStreet: 'Prueba "paradas de Gran Vía".',
    whichStreetReprompt: '¿Qué calle busco, o qué número de parada?',
    stopItem: (id: number | string, name: string, distance?: string) => `la ${id}, ${name}${distance ? ', ' + distance : ''}`,
    nearby: (items: string) => `Las paradas más cercanas son ${items}. Di el número de la que quieras y te digo los autobuses.`,
    nearbySubtitle: 'Paradas cercanas',
    hintStop: (n: number | string) => `Prueba "parada ${n}".`,
    sayNumber: (n: number | string) => `Di el número, por ejemplo ${n}.`,
    askStreet: '¿De qué calle o plaza busco la parada? Por ejemplo, di "paradas de Gran Vía".',
    streetSearchSubtitle: 'Buscar por calle',
    noStreet: (query: string) => `No encuentro paradas de Salamanca en "${query}". Prueba con otra calle, o dime el número del poste.`,
    noResultsSubtitle: 'Sin resultados',
    severalOnStreet: (query: string, items: string) => `En "${query}" hay varias paradas: ${items}. Di el número de la que quieras.`,
    stopsInSubtitle: (query: string) => `Paradas en ${query}`,
    badSaveNumber: 'No he entendido el número de parada. ¿Qué número de parada quieres guardar?',
    badNumberRepeat: 'No he entendido el número de parada. ¿Puedes repetirlo?',
    help: (offer: string, mapPart: string, url: string) =>
        'Puedo consultar los próximos autobuses de Salamanca y ayudarte a elegir la parada. ' + offer + ' '
        + 'También puedes preguntar por una línea: "cuándo llega el 4", y te digo si está cerca. '
        + 'Para recordarla, di "guarda la parada 199", o, después de consultarla, "Alexa, dile a Bus Salamanca que guarde esta parada". '
        + mapPart + `Los números están en el poste y en ${url}. ¿Qué quieres hacer?`,
    helpMap: 'En esta pantalla también puedo enseñarte el mapa con los autobuses en directo: di "muéstrame el mapa" o "mapa de la línea 4". ',
    helpSubtitle: 'Ayuda',
    helpReprompt: 'Di "mis paradas favoritas", "paradas cercanas", una calle, o un número de parada.',
    askStopToCheck: '¿Qué número de parada quieres consultar?',
    fallback: 'Lo siento, eso no lo sé hacer. Puedo consultar los próximos autobuses de una parada de Salamanca, '
        + 'decirte tus favoritas, las que tienes cerca, o buscar una por una calle. '
        + 'Di, por ejemplo, "consulta la parada 199", "mis paradas favoritas" o "paradas de Gran Vía".',
    bye: '¡Adiós! Espero que llegues a tiempo al autobús.',
    byeSubtitle: 'Hasta pronto',
    hintOpen: 'Prueba "Alexa, abre Bus Salamanca".',
    error: 'Lo siento, ha ocurrido un problema al consultar los autobuses. Inténtalo de nuevo en unos segundos.',

    // --- one line -------------------------------------------------------
    askStopForLine: (line: string, example: number) => `¿En qué parada esperas la línea ${line}? Di el número, por ejemplo ${example}.`,
    lineNotDue: (line: string) => `Ahora mismo no hay ningún autobús de la línea ${line} previsto.`,

    // --- map ------------------------------------------------------------
    mapNeedsScreen: (url: string) => `El mapa con los autobuses en directo se ve en los Echo con pantalla, como el Echo Show, y en ${url}. `
        + 'Aquí puedo decirte cuándo llega el autobús: di "parada" y el número.',
    mapSubtitle: 'Mapa en directo',
    lineTitle: (line: string) => `Línea ${line}`,
    noSuchLine: (line: string) => `No encuentro la línea ${line} en los autobuses urbanos de Salamanca.`,
    hintMap: 'Prueba "muéstrame el mapa".',
    unavailableTitle: 'Bus Salamanca - Servicio no disponible',
    mapUnavailable: 'Ahora mismo no puedo cargar el mapa de los autobuses. Vuelve a intentarlo en unos minutos.',
    liveTitle: 'Autobuses en directo',
    lineMapSubtitle: 'Recorrido y autobuses en directo',
    cityMapSubtitle: 'Toda la red de Salamanca',
    backToStop: (n: number) => `‹ Parada ${n}`,
    wholeNetwork: 'Toda la red',
    busesSpeech: (count: number) => count === 0
        ? 'Ahora mismo no hay autobuses circulando.'
        : count === 1 ? 'Ahora hay un autobús circulando.' : `Ahora hay ${count} autobuses circulando.`,
    lineMapSpeech: (line: string, buses: string) => `Este es el recorrido de la línea ${line}. ${buses}`,
    cityMapSpeech: (buses: string) => `Este es el mapa de los autobuses en directo. ${buses}`,
    lineCard: (line: string) => `Bus Salamanca - Línea ${line}`,
    mapCard: 'Bus Salamanca - Mapa',

    // --- the address of the device --------------------------------------
    outOfTown: 'La dirección de este dispositivo no está en Salamanca capital, y los autobuses urbanos no llegan ahí. '
        + 'Dime una calle de Salamanca, por ejemplo "paradas de Gran Vía", o el número de una parada.',
    outOfTownSubtitle: 'Fuera de Salamanca',
    noStopsOnYourStreet: (street: string) => `No encuentro paradas en tu calle, ${street}. Dime una calle cercana, por ejemplo "paradas de Gran Vía", o el número del poste.`,
    oneOnYourStreet: (id: number | string, name: string) => `En tu calle está la parada ${id}, ${name}. Di "parada ${id}" y te digo los autobuses.`,
    severalOnYourStreet: (items: string) => `En tu calle están ${items}. Di el número de la que quieras y te digo los autobuses.`,
    yourStreetSubtitle: 'Paradas en tu calle',
    yourStreet: (name: string) => `tu calle, ${name},`,
    nearestToPlace: (where: string, items: string, count: number) => count === 1
        ? `La parada más cercana a ${where} es ${items}. Di el número y te digo los autobuses.`
        : `Las paradas más cercanas a ${where} son ${items}. Di el número de la que quieras y te digo los autobuses.`,
    nearPlaceSubtitle: (name: string) => `Cerca de ${name}`,
    nearPlaceScreen: (name: string) => `Paradas más cercanas a ${name}: toca una para ver sus autobuses.`,
    metersAway: (m: number) => `a ${m} m`,
    tiedItem: (place: string, stop: string) => `cerca de ${place}, ${stop}`,
    tied: (query: string, items: string) => `Hay varios sitios que se llaman "${query}": ${items}. Di el número de la que quieras, o dime la calle completa.`,
    tiedSubtitle: (query: string) => `Varios sitios: ${query}`,
    tiedReprompt: (n: number | string) => `Di el número, por ejemplo ${n}, o la calle completa.`,
    tiedScreen: (query: string) => `Hay varios sitios que se llaman "${query}". Toca la parada del que buscas.`,

    // --- saving and arrivals --------------------------------------------
    saveFromScreenError: 'No he podido guardar la parada. Inténtalo de nuevo.',
    savedFromScreen: (n: number) => `Guardada. La parada ${n} está en tus favoritas.`,
    savedButton: '✓ Guardada',
    saveError: 'Ha ocurrido un error al guardar la parada. Inténtalo de nuevo.',
    savedSubtitle: (n: number) => `Parada ${n} guardada`,
    saved: (n: number, name: string) => `He guardado la parada ${n}${name ? ', ' + name : ''}. A partir de ahora, con decir "Alexa, abre Bus Salamanca" te diré los próximos autobuses de esa parada.`,
    serviceUnavailable: SERVICE_UNAVAILABLE as string,
    cannotCheckSubtitle: 'No se puede consultar',
    hintRetry: 'Vuelve a intentarlo en unos minutos.',
    stopCardTitle: (n: string) => `Bus Salamanca - Parada ${n}`,
    unknownStopSubtitle: 'Parada desconocida',
    unknownStop: (n: string) => `No encuentro la parada ${n} en los autobuses urbanos de Salamanca. El número está en el poste de la parada.`,
    intro: (n: string, name: string) => name ? `Parada ${n}, ${name}. ` : `Parada ${n}. `,
    noArrivals: 'Ahora mismo no hay autobuses previstos.',
    noArrivalsSubtitle: 'Sin autobuses previstos',
    noArrivalsAt: (n: string, name: string) => `Ahora mismo no hay autobuses previstos para la parada ${n}${name ? ', ' + name : ''}.`,

    // --- screens --------------------------------------------------------
    screen: {
        header: (n: string) => `BUS SALAMANCA - PARADA ${n} `,
        nextLines: 'Próximas líneas de autobuses en llegar: ',
        line: (line: string | number) => `Línea ${line}`,
        inMinutes: (n: number) => n < 1 ? 'llegando' : `en ${n} minutos`,
        count: (n: number) => n === 0 ? 'Ningún autobús circulando' : n === 1 ? '1 autobús circulando' : `${n} autobuses circulando`,
        paused: 'Pausado · di "Alexa, muestra el mapa"',
        networkMap: 'Mapa de la red',
        save: '★ Guardar parada',
        panelTitle: (n: number | string) => `BUS SALAMANCA · PARADA ${n}`,
        stop: (n: number | string) => `Parada ${n}`,
        nextBuses: 'Próximos autobuses',
        noArrivals: 'Sin autobuses previstos ahora mismo.',
        liveTap: '● En directo · toca un autobús para ver su línea',
        live: '● En directo',
        noBuses: 'Ahora no hay autobuses circulando. El servicio nocturno es limitado.',
    },
};

export type Messages = typeof es;
