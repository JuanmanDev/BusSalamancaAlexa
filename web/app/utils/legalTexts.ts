/**
 * The privacy policy and the terms of use of the Alexa skill and this website. The skill's store
 * page links straight to them, and Amazon's review reads them: keep them true to what the code
 * stores (src/services/StorageService.ts, the request log in src/handlers/index.ts) and sends.
 * In Spanish and English; the other languages of the site show the English one.
 */
export interface LegalText {
    title: string
    description: string
    updated: string
    intro: string[]
    sections: { title: string, paragraphs?: string[], items?: string[] }[]
}

const ISSUES = 'https://github.com/JuanmanDev/BusSalamancaAlexa/issues'

export const PRIVACY: Record<'es' | 'en', LegalText> = {
    es: {
        title: 'Política de privacidad',
        description: 'Qué datos usan la skill de Alexa Bus Salamanca y esta web, para qué, cuánto tiempo se guardan y cómo borrarlos.',
        updated: 'Última actualización: 28 de diciembre de 2026',
        intro: [
            'Esta política explica qué datos usan la skill de Alexa «Bus Salamanca» y la web bussalamanca.juanman.tech, para qué los usan y cómo puedes borrarlos.',
            'El responsable es Juan Manuel, desarrollador independiente del proyecto (juanman.tech). Bus Salamanca es gratuito, no tiene anuncios y no vende ni cede tus datos.',
        ],
        sections: [
            {
                title: 'Qué datos usa la skill de Alexa',
                items: [
                    'Tus paradas favoritas: hasta cinco números de parada, con la fecha en que las guardaste. Van unidas al identificador anónimo de usuario que Alexa da a la skill. Con él no podemos saber quién eres.',
                    'La ubicación o la dirección de tu dispositivo, solo si pides «paradas cercanas» y das permiso en la app de Alexa. Se usan en ese momento para encontrar las paradas y no se guardan.',
                    'Si añades el widget del Echo Show, el identificador anónimo que Alexa da a ese dispositivo y la fecha en que lo añadiste, para poder enviarle los próximos autobuses.',
                    'Un registro técnico de las peticiones, para detectar fallos: idioma, tamaño de la pantalla, parte del identificador del dispositivo (completo si tiene el widget) y lo que Alexa ha entendido, como el número de parada, la línea o la calle.',
                ],
                paragraphs: ['La skill no recibe tu voz ni grabaciones: Amazon la convierte en texto y nos envía la petición. Tampoco recibe tu nombre, tu correo ni tu teléfono. El tratamiento que hace Amazon se explica en su propio aviso de privacidad.'],
            },
            {
                title: 'Qué datos usa la web',
                items: [
                    'Tus favoritos, búsquedas recientes, avisos y ajustes se guardan en tu navegador, no en nuestro servidor.',
                    'Tu ubicación, solo si la compartes, se usa en tu navegador para mostrar las paradas cercanas.',
                    'En el planificador de rutas, la dirección que escribes o el punto que eliges, incluida tu ubicación si la usas como origen o destino, se pueden enviar a Nominatim, el buscador de direcciones de OpenStreetMap.',
                    'Los mapas se descargan de OpenFreeMap u OpenStreetMap, que reciben tu dirección IP, como cualquier web que visitas.',
                    'Estadísticas de uso con Umami, en nuestro propio servidor y sin cookies: páginas vistas, botones pulsados y el texto buscado cuando eliges un resultado. No sirven para identificarte.',
                    'Una cookie que recuerda el idioma que has elegido.',
                    'El servidor anota cada petición por seguridad y para detectar fallos: dirección IP, fecha, navegador y dirección pedida, que incluye el texto si buscas una calle.',
                ],
            },
            {
                title: 'Para qué se usan',
                paragraphs: ['Solo para darte el servicio que pides, mantenerlo funcionando y saber qué partes se usan. No se usan para publicidad ni para crear perfiles. Tratamos los datos necesarios para prestarte el servicio, la ubicación con tu permiso, y los registros y las estadísticas por nuestro interés en que funcione bien.'],
            },
            {
                title: 'Con quién se comparten',
                paragraphs: ['Con nadie más que los servicios indicados aquí: Amazon, que hace funcionar Alexa, y los servicios de mapas y direcciones que usa la web. A Salamanca de Transportes solo se le pregunta por paradas y autobuses, sin ningún dato tuyo.'],
            },
            {
                title: 'Cuánto tiempo se guardan',
                items: [
                    'Las paradas favoritas de la skill, mientras uses la skill o hasta que pidas borrarlas.',
                    'El identificador del dispositivo con el widget, hasta que quites el widget.',
                    'Los registros técnicos y de accesos, mientras hagan falta para la seguridad y para detectar fallos. No tienen un plazo fijo, y puedes pedir que borremos lo que se refiera a ti.',
                    'La ubicación y la dirección no se guardan.',
                ],
            },
            {
                title: 'Cómo retirar los permisos y borrar tus datos',
                items: [
                    'Permisos de ubicación y dirección: en la app de Alexa, en los ajustes de la skill Bus Salamanca. La skill sigue funcionando sin ellos: puedes buscar por calle o por número.',
                    'Widget: quítalo del Echo Show y se borra el identificador del dispositivo.',
                    'Paradas favoritas de la skill: pídenos que las borremos por los medios de contacto. Si desactivas la skill, Alexa crea un identificador nuevo la próxima vez, y las anteriores dejan de estar unidas a ti.',
                    'Web: borra los datos de este sitio en tu navegador.',
                ],
                paragraphs: ['Tienes derecho a acceder a tus datos, corregirlos, borrarlos, oponerte a su uso, limitarlo o llevártelos. También puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es).'],
            },
            {
                title: 'Menores',
                paragraphs: ['La skill y la web son para el público general, no están dirigidas a menores y no piden datos personales.'],
            },
            {
                title: 'Contacto y cambios',
                paragraphs: [
                    `Para cualquier duda o petición, escríbenos en ${ISSUES} (es público: no incluyas datos personales) o por los medios de contacto de https://juanman.tech.`,
                    'Si esta política cambia, publicaremos aquí la nueva versión con su fecha.',
                ],
            },
        ],
    },
    en: {
        title: 'Privacy policy',
        description: 'What data the Bus Salamanca Alexa skill and this website use, what for, how long it is kept and how to delete it.',
        updated: 'Last updated: 28 December 2026',
        intro: [
            'This policy explains what data the "Bus Salamanca" Alexa skill and the website bussalamanca.juanman.tech use, what for, and how you can delete it.',
            'The controller is Juan Manuel, the independent developer of the project (juanman.tech). Bus Salamanca is free, has no ads, and does not sell or hand over your data.',
        ],
        sections: [
            {
                title: 'Data the Alexa skill uses',
                items: [
                    'Your favourite stops: up to five stop numbers, with the date you saved them. They are linked to the anonymous user identifier Alexa gives the skill. It does not tell us who you are.',
                    'The location or address of your device, only if you ask for "stops near me" and give permission in the Alexa app. They are used at that moment to find the stops and are not stored.',
                    'If you add the Echo Show widget, the anonymous identifier Alexa gives that device and the date you added it, so that we can send it the next buses.',
                    'A technical log of requests, to find faults: language, screen size, part of the device identifier (all of it if it has the widget) and what Alexa understood, such as the stop number, the line or the street.',
                ],
                paragraphs: ['The skill never receives your voice or any recording: Amazon turns it into text and sends us the request. It does not receive your name, email or phone number either. What Amazon does with your data is explained in its own privacy notice.'],
            },
            {
                title: 'Data the website uses',
                items: [
                    'Your favourites, recent searches, alerts and settings are kept in your browser, not on our server.',
                    'Your location, only if you share it, is used in your browser to show the stops nearby.',
                    'In the route planner, the address you type or the point you choose, including your location if you use it as origin or destination, may be sent to Nominatim, the address search of OpenStreetMap.',
                    'Maps are downloaded from OpenFreeMap or OpenStreetMap, which receive your IP address, like any website you visit.',
                    'Usage statistics with Umami, on our own server and without cookies: pages viewed, buttons pressed and the text searched for when you choose a result. They are not used to identify you.',
                    'A cookie that remembers the language you chose.',
                    'The server logs each request for security and to find faults: IP address, date, browser and the address requested, which includes the text if you search for a street.',
                ],
            },
            {
                title: 'What it is used for',
                paragraphs: ['Only to give you the service you ask for, keep it running and know which parts are used. It is not used for advertising or profiling. We process the data needed to provide the service, your location with your permission, and logs and statistics for our interest in the service working well.'],
            },
            {
                title: 'Who it is shared with',
                paragraphs: ['Nobody other than the services named here: Amazon, which runs Alexa, and the map and address services the website uses. Salamanca de Transportes is only asked about stops and buses, with no data of yours.'],
            },
            {
                title: 'How long it is kept',
                items: [
                    'The favourite stops of the skill, while you use the skill or until you ask us to delete them.',
                    'The identifier of a device with the widget, until you remove the widget.',
                    'Technical and access logs, while they are needed for security and to find faults. They have no fixed period, and you can ask us to delete what refers to you.',
                    'Location and address are not stored.',
                ],
            },
            {
                title: 'Withdrawing permissions and deleting your data',
                items: [
                    'Location and address permissions: in the Alexa app, in the settings of the Bus Salamanca skill. The skill still works without them: you can search by street or by number.',
                    'Widget: remove it from the Echo Show and the identifier of the device is deleted.',
                    'Favourite stops of the skill: ask us to delete them using the contact details below. If you disable the skill, Alexa creates a new identifier next time, and the earlier ones are no longer linked to you.',
                    'Website: clear the data of this site in your browser.',
                ],
                paragraphs: ['You have the right to access, correct, delete, object to, restrict or take away your data. You can also complain to the Spanish Data Protection Agency (aepd.es).'],
            },
            {
                title: 'Children',
                paragraphs: ['The skill and the website are for a general audience, are not directed at children and do not ask for personal details.'],
            },
            {
                title: 'Contact and changes',
                paragraphs: [
                    `For any question or request, write to us at ${ISSUES} (it is public: do not include personal data) or through the contact details at https://juanman.tech.`,
                    'If this policy changes, the new version will be published here with its date.',
                ],
            },
        ],
    },
}

export const TERMS: Record<'es' | 'en', LegalText> = {
    es: {
        title: 'Condiciones de uso',
        description: 'Condiciones de uso de la skill de Alexa Bus Salamanca y de esta web.',
        updated: 'Última actualización: 28 de diciembre de 2026',
        intro: ['Al usar la skill de Alexa «Bus Salamanca» o la web bussalamanca.juanman.tech aceptas estas condiciones.'],
        sections: [
            { title: 'Qué es', paragraphs: ['Un servicio gratuito e informativo sobre los autobuses urbanos de Salamanca. Es un proyecto independiente y de código abierto, sin relación con Salamanca de Transportes ni con el Ayuntamiento de Salamanca.'] },
            { title: 'Los tiempos son estimaciones', paragraphs: ['Las llegadas, las posiciones de los autobuses y las rutas proceden de fuentes públicas y de cálculos propios. Pueden contener errores, retrasarse o faltar. No los uses como única referencia si no puedes permitirte perder el autobús.'] },
            { title: 'Disponibilidad', paragraphs: ['El servicio se ofrece tal cual, sin garantías. Puede cambiar, interrumpirse o dejar de funcionar en cualquier momento. En la medida en que lo permite la ley, no respondemos de los perjuicios derivados de su uso.'] },
            { title: 'Uso correcto', paragraphs: ['No uses el servicio para sobrecargarlo, atacarlo ni extraer datos de forma masiva.'] },
            { title: 'Contacto', paragraphs: [`Puedes escribirnos en ${ISSUES} o por los medios de contacto de https://juanman.tech.`] },
        ],
    },
    en: {
        title: 'Terms of use',
        description: 'Terms of use of the Bus Salamanca Alexa skill and this website.',
        updated: 'Last updated: 28 December 2026',
        intro: ['By using the "Bus Salamanca" Alexa skill or the website bussalamanca.juanman.tech you accept these terms.'],
        sections: [
            { title: 'What it is', paragraphs: ['A free information service about the city buses of Salamanca, Spain. It is an independent, open source project, not affiliated with Salamanca de Transportes or the city council.'] },
            { title: 'Times are estimates', paragraphs: ['Arrivals, bus positions and routes come from public sources and our own calculations. They may be wrong, late or missing. Do not rely on them alone if you cannot afford to miss the bus.'] },
            { title: 'Availability', paragraphs: ['The service is provided as is, without warranty. It may change, be interrupted or stop at any time. As far as the law allows, we are not liable for damage arising from its use.'] },
            { title: 'Fair use', paragraphs: ['Do not use the service to overload it, attack it or extract data in bulk.'] },
            { title: 'Contact', paragraphs: [`You can write to us at ${ISSUES} or through the contact details at https://juanman.tech.`] },
        ],
    },
}

/** A text cut at its links, so that they can be tapped. */
export function withLinks(text: string): { text: string, href?: string }[] {
    return text.split(/(https?:\/\/[^\s)]*[^\s).,])/).filter(Boolean)
        .map(part => /^https?:/.test(part) ? { text: part.replace(/^https:\/\//, ''), href: part } : { text: part })
}
