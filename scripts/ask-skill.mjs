/**
 * Asks a skill running locally, as an Echo would, and gives back what it says and shows:
 *
 *     PORT=3977 STORAGE=memory VERIFY_SIGNATURE=false npx tsx src/server.ts
 *
 * For the store pictures and the video. SKILL sets the address; never point it at production.
 */
const SKILL = process.env.SKILL ?? 'http://localhost:3977';

async function send(request, screen) {
    const user = { userId: 'store-pictures' };
    const application = { applicationId: 'store-pictures' };
    const body = {
        version: '1.0',
        session: { new: true, sessionId: `store-${Math.random()}`, application, user },
        context: {
            System: { application, user, device: { deviceId: `store-${screen}`, supportedInterfaces: screen ? { 'Alexa.Presentation.APL': {} } : {} } },
            ...(screen ? { Viewport: { shape: 'RECTANGLE', dpi: 160, pixelWidth: screen[0], pixelHeight: screen[1] } } : {}),
        },
        request: { requestId: 'store', locale: 'es-ES', timestamp: new Date().toISOString(), ...request },
    };
    const answer = await fetch(SKILL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!answer.ok) throw new Error(`${JSON.stringify(request)}: ${answer.status} ${await answer.text()}`);
    const { response } = await answer.json();
    return {
        speech: response.outputSpeech?.ssml.replace(/<[^>]+>/g, ''),
        apl: response.directives?.find(d => d.type === 'Alexa.Presentation.APL.RenderDocument'),
    };
}

/** An intent with its slots; `screen` is [width, height] in dp, or nothing for a speaker. */
export const ask = (name, slots = {}, screen) => send({
    type: 'IntentRequest',
    intent: { name, confirmationStatus: 'NONE', slots: Object.fromEntries(Object.entries(slots).map(([k, value]) => [k, { name: k, value }])) },
}, screen);

/** A tap on a map screen, with the arguments its button carries (see MapAPL.ts). */
export const tap = (args, screen) => send({ type: 'Alexa.Presentation.APL.UserEvent', token: 'BusSalamancaMap', arguments: args }, screen);
