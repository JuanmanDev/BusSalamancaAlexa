/**
 * The classic skill ("Alexa, abre Bus Salamanca"), run in-process through the ASK SDK exactly as
 * the HTTP endpoint runs it, against fake web and SIRI services. Covers what Alexa+ sends on top
 * of classic Alexa: CanFulfillIntentRequest, numbers in words, extra slots and intents.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SPOKEN_199, canFulfill, envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';

let world: FakeWorld;
let invoke: (body: unknown) => Promise<any>;

before(async () => {
    world = await startFakes();
    useFakes(world);
    const { createSkill } = await import('../src/skill.ts');
    const { MemoryStorage } = await import('../src/services/StorageService.ts');
    const skill = createSkill(new MemoryStorage());
    invoke = (body) => skill.invoke(body as any);
});

after(async () => {
    await world.close();
});

/** Every spoken answer must say whether the session goes on: Alexa+ drops half-open sessions. */
function assertWellFormed(out: any) {
    const r = out.response;
    if (r.outputSpeech) {
        assert.equal(typeof r.shouldEndSession, 'boolean', 'shouldEndSession must be explicit');
        if (r.shouldEndSession === false) assert.ok(r.reprompt, 'an open session needs a reprompt');
    }
    assert.ok(!(r.card && r.card.type && Array.isArray(r.card)), 'one card at most');
}

describe('arrivals: the same minutes as the web', () => {
    test('stop in digits reads the web arrival model, ranges and "unos" included', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' }), { apl: true }));
        assertWellFormed(out);
        assert.equal(speechOf(out), `Parada 199, Plaza Mayor. ${SPOKEN_199}`);
        assert.equal(out.response.shouldEndSession, true);
        assert.equal(out.response.directives?.[0]?.type, 'Alexa.Presentation.APL.RenderDocument');
        const apl = JSON.stringify(out.response.directives[0].document);
        assert.ok(apl.includes('5 a 9 min') && apl.includes('unos 12 min') && apl.includes('llegando'), 'the screen shows what is said');
    });

    test('stop in Spanish words (Alexa+ fills slots this way)', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: 'ciento noventa y nueve' })));
        assert.ok(speechOf(out).startsWith('Parada 199, Plaza Mayor.'));
    });

    test('stop said digit by digit is 199, not 1+9+9', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: 'uno nueve nueve' })));
        assert.ok(speechOf(out).startsWith('Parada 199,'), speechOf(out));
    });

    test('a stop with nothing due says so, with its name', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '41' })));
        assertWellFormed(out);
        assert.match(speechOf(out), /no hay autobuses previstos para la parada 41, Gran Vía/);
    });

    test('a stop that does not exist is not "no buses"', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '9999' })));
        assertWellFormed(out);
        assert.match(speechOf(out), /No encuentro la parada 9999/);
    });

    test('SIRI down is said as such, never as "no buses"', async () => {
        world.web.mode = 'siri-down';
        try {
            const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' })));
            assertWellFormed(out);
            assert.match(speechOf(out), /no responde/);
            assert.doesNotMatch(speechOf(out), /no hay autobuses/i);
        } finally {
            world.web.mode = 'ok';
        }
    });

    test('web app down: SIRI directly, said as approximate', async () => {
        world.web.mode = 'broken';
        const before = world.siri.requests;
        try {
            const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' })));
            assertWellFormed(out);
            assert.equal(world.siri.requests, before + 1);
            assert.match(speechOf(out), /Línea 4 llega en unos (5|6) minutos\./);
        } finally {
            world.web.mode = 'ok';
        }
    });
});

describe('classic flow: "abre Bus Salamanca"', () => {
    const userId = 'amzn1.ask.account.SAVER';

    test('launch with no saved stop asks for one and keeps listening', async () => {
        const out = await invoke(envelope({ type: 'LaunchRequest' }, { userId }));
        assertWellFormed(out);
        assert.equal(out.response.shouldEndSession, false);
        assert.equal(out.sessionAttributes?.pendingAction, 'check');
    });

    test('"la 199" answers the pending question', async () => {
        const out = await invoke(envelope(intent('StopNumberOnlyIntent', { stopNumber: 'la 199' }), { userId, newSession: false, attributes: { pendingAction: 'check' } }));
        assert.ok(speechOf(out).startsWith('Parada 199,'));
    });

    test('save a stop, then launch reads it', async () => {
        const saved = await invoke(envelope(intent('AddStopIntent', { stopNumber: '199' }), { userId }));
        assertWellFormed(saved);
        assert.match(speechOf(saved), /He guardado la parada 199, Plaza Mayor\./);

        const launch = await invoke(envelope({ type: 'LaunchRequest' }, { userId }));
        assertWellFormed(launch);
        assert.equal(speechOf(launch), `En Plaza Mayor, ${SPOKEN_199[0].toLowerCase()}${SPOKEN_199.slice(1)}`);

        const mine = await invoke(envelope(intent('CheckMyStopIntent'), { userId }));
        assert.match(speechOf(mine), /Tu parada guardada es la número 199\. Está en Plaza Mayor\./);
    });

    test('pending save takes the number', async () => {
        const out = await invoke(envelope(intent('StopNumberOnlyIntent', { stopNumber: '41' }), { userId: 'amzn1.ask.account.OTHER', newSession: false, attributes: { pendingAction: 'save' } }));
        assert.match(speechOf(out), /He guardado la parada 41/);
    });

    test('an unresolved slot ("?") asks again', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '?' })));
        assertWellFormed(out);
        assert.equal(out.response.shouldEndSession, false);
        assert.match(speechOf(out), /No he entendido el número de parada/);
    });
});

describe('built-in and extra intents Alexa+ sends', () => {
    for (const name of ['AMAZON.HelpIntent', 'AMAZON.FallbackIntent', 'AMAZON.YesIntent']) {
        test(`${name} keeps the conversation going`, async () => {
            const out = await invoke(envelope(intent(name)));
            assertWellFormed(out);
            assert.equal(out.response.shouldEndSession, false);
            assert.ok(speechOf(out).length > 0);
        });
    }

    for (const name of ['AMAZON.StopIntent', 'AMAZON.CancelIntent', 'AMAZON.NoIntent', 'AMAZON.NavigateHomeIntent']) {
        test(`${name} says goodbye and closes`, async () => {
            const out = await invoke(envelope(intent(name)));
            assertWellFormed(out);
            assert.equal(out.response.shouldEndSession, true);
        });
    }

    test('AMAZON.RepeatIntent repeats the last question', async () => {
        const out = await invoke(envelope(intent('AMAZON.RepeatIntent'), { newSession: false, attributes: { lastSpeech: '¿Qué parada?' } }));
        assert.equal(speechOf(out), '¿Qué parada?');
    });

    test('an intent this model never defined falls back instead of erroring', async () => {
        const out = await invoke(envelope(intent('SomethingNewFromAlexaPlus')));
        assertWellFormed(out);
        assert.doesNotMatch(speechOf(out), /ha ocurrido un problema/);
        assert.match(speechOf(out), /Puedo consultar los próximos autobuses/);
    });

    test('an unknown intent that carries a stop number answers that stop', async () => {
        const out = await invoke(envelope(intent('AMAZON.SearchAction<object@BusStop>', { number: '199' })));
        assert.ok(speechOf(out).startsWith('Parada 199,'), speechOf(out));
    });

    test('the stop number in a resolved slot value wins', async () => {
        const req = intent('CheckAnyStopIntent', { stopNumber: 'la ciento noventa y nueve' }) as any;
        req.intent.slots.stopNumber.resolutions = { resolutionsPerAuthority: [{ status: { code: 'ER_SUCCESS_MATCH' }, values: [{ value: { name: '199' } }] }] };
        const out = await invoke(envelope(req));
        assert.ok(speechOf(out).startsWith('Parada 199,'));
    });

    test('SessionEndedRequest gets an empty answer', async () => {
        const out = await invoke(envelope({ type: 'SessionEndedRequest', reason: 'USER_INITIATED' }));
        assert.equal(out.response.outputSpeech, undefined);
    });

    test('System.ExceptionEncountered gets an empty answer: Alexa takes none', async () => {
        const out = await invoke(envelope({ type: 'System.ExceptionEncountered', error: { type: 'INVALID_RESPONSE', message: 'x' }, cause: { requestId: 'r' } }));
        assert.equal(out.response.outputSpeech, undefined);
        assert.equal(out.response.directives, undefined);
    });
});

describe('CanFulfillIntentRequest (name-free routing)', () => {
    const verdict = async (req: unknown) => (await invoke(envelope(req as any))).response.canFulfillIntent;

    test('stop in digits: YES', async () => {
        const v = await verdict(canFulfill('CheckAnyStopIntent', { stopNumber: '199' }));
        assert.equal(v.canFulfill, 'YES');
        assert.deepEqual(v.slots.stopNumber, { canUnderstand: 'YES', canFulfill: 'YES' });
    });

    test('stop in words: YES', async () => {
        assert.equal((await verdict(canFulfill('CheckAnyStopIntent', { stopNumber: 'ciento noventa y nueve' }))).canFulfill, 'YES');
    });

    test('extra slots Alexa+ adds (a city, a time) do not lower the verdict', async () => {
        const v = await verdict(canFulfill('CheckAnyStopIntent', { stopNumber: '199', city: 'Salamanca', time: 'ahora' }));
        assert.equal(v.canFulfill, 'YES');
        assert.equal(v.slots.city.canFulfill, 'YES');
    });

    test('a stop number that is not a number: MAYBE', async () => {
        assert.equal((await verdict(canFulfill('CheckAnyStopIntent', { stopNumber: '?' }))).canFulfill, 'MAYBE');
    });

    test('the saved-stop intent needs no slot: YES', async () => {
        assert.equal((await verdict(canFulfill('CheckMyStopIntent'))).canFulfill, 'YES');
    });

    test('someone else\'s intent: NO', async () => {
        assert.equal((await verdict(canFulfill('OrderPizzaIntent'))).canFulfill, 'NO');
    });
});

describe('favourites, nearby stops and a street', () => {
    const userId = 'amzn1.ask.account.PLACES';

    test('two saved stops are both said, newest first, and the session stays open', async () => {
        await invoke(envelope(intent('AddStopIntent', { stopNumber: '41' }), { userId }));
        await invoke(envelope(intent('AddStopIntent', { stopNumber: '199' }), { userId }));
        const out = await invoke(envelope(intent('ListFavoritesIntent'), { userId }));
        assertWellFormed(out);
        assert.equal(out.response.shouldEndSession, false);
        assert.match(speechOf(out), /Tus paradas favoritas son la 199, Plaza Mayor y la 41, Gran Vía/);
        assert.match(speechOf(out), /paradas cercanas/);
    });

    test('with no favourites it offers a street or the nearby search', async () => {
        const out = await invoke(envelope(intent('ListFavoritesIntent'), { userId: 'amzn1.ask.account.NONE' }));
        assertWellFormed(out);
        assert.match(speechOf(out), /No tienes paradas favoritas/);
        assert.match(speechOf(out), /calle/);
        assert.equal(out.response.shouldEndSession, false);
    });

    test('nearby stops use the device location and ignore stops further than 700 m', async () => {
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { geo: { lat: 40.9651, lng: -5.6641 } }));
        assertWellFormed(out);
        assert.match(speechOf(out), /la 199, Plaza Mayor, a \d+ metros/);
        assert.match(speechOf(out), /la 41, Gran Vía/);
        assert.doesNotMatch(speechOf(out), /Portugal/);
        assert.equal(out.response.shouldEndSession, false);
    });

    test('without a location it asks for permission and offers a street', async () => {
        const out = await invoke(envelope(intent('NearbyStopsIntent')));
        assertWellFormed(out);
        assert.equal(out.response.shouldEndSession, false);
        assert.equal(out.response.card?.type, 'AskForPermissionsConsent');
        assert.match(speechOf(out), /ubicación/);
        assert.match(speechOf(out), /Gran Vía/);
    });

    test('a denied location does not pretend to know where they are', async () => {
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { geo: 'denied' }));
        assert.match(speechOf(out), /No tengo permiso/);
        assert.equal(out.response.card?.type, 'AskForPermissionsConsent');
    });

    test('one street match answers with that stop\'s buses', async () => {
        const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'gran via' })));
        assertWellFormed(out);
        assert.match(speechOf(out), /parada 41, Gran Vía/);
    });

    test('several street matches ask which number', async () => {
        const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'avenida de portugal' })));
        assertWellFormed(out);
        assert.equal(out.response.shouldEndSession, false);
        assert.match(speechOf(out), /varias paradas/);
        assert.match(speechOf(out), /45/);
        assert.match(speechOf(out), /46/);
    });

    test('an unknown street says so and offers the stop number', async () => {
        const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'calle que no existe' })));
        assert.match(speechOf(out), /No encuentro paradas/);
        assert.equal(out.response.shouldEndSession, false);
    });

    test('a street with no stop names the nearest ones, never opening one by itself', async () => {
        world.web.places = {
            stops: [],
            places: [{ name: 'Calle del Pico de Jálama', kind: 'street', score: 30, stops: [
                { id: '199', name: 'C/mno. Miranda, 55', meters: 3, lines: ['9'] },
                { id: '193', name: 'Pº. Los Madroños, s/n', meters: 161, lines: ['7'] },
            ] }],
            placesFirst: true,
        };
        try {
            const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'la calle pico jalama' }), { apl: true }));
            assertWellFormed(out);
            const said = speechOf(out);
            assert.match(said, /Las paradas más cercanas a Calle del Pico de Jálama son/);
            assert.match(said, /la 199, Camino Miranda, 55, a 10 metros/);
            assert.match(said, /la 193, Paseo Los Madroños, sin número, a 160 metros/);
            assert.equal(out.response.shouldEndSession, false);
            const doc = out.response.directives[0].document;
            assert.match(JSON.stringify(doc), /"arguments":\["openStop","199"\]/, 'the stops can be tapped');
        } finally {
            world.web.places = undefined;
        }
    });

    test('a square said as "la plaza {street}" keeps its kind, and a tie offers each place', async () => {
        world.web.places = {
            stops: [],
            places: [
                { name: 'Calle Mayor', kind: 'street', score: 30, stops: [{ id: '143', name: 'C/ Río Mondego, fren. 61', meters: 39, lines: ['1'] }] },
                { name: 'Plaza Mayor', kind: 'street', score: 30, stops: [{ id: '266', name: 'Pza. San Julían, 6', meters: 214, lines: ['2'] }] },
            ],
            placesFirst: true,
        };
        try {
            const tie = speechOf(await invoke(envelope(intent('SearchStreetIntent', { street: 'mayor' }))));
            assert.match(tie, /Hay varios sitios que se llaman "mayor": cerca de Calle Mayor, la 143, .* y cerca de Plaza Mayor, la 266/);
            await invoke(envelope(intent('SearchSquareIntent', { street: 'mayor' })));
            assert.ok(world.web.requests.some(u => u === '/api/bus/places?q=plaza+mayor'), 'the square intent searches "plaza mayor"');
        } finally {
            world.web.places = undefined;
        }
    });

    test('"la parada más cercana a mí" is the nearby search', async () => {
        const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'mí' }), { geo: { lat: 40.9651, lng: -5.6641 } }));
        assert.match(speechOf(out), /Las paradas más cercanas son la 199/);
    });

    test('abbreviations in the catalogue are read out in full', async () => {
        world.web.places = { stops: [{ id: '199', name: 'C/mno. Miranda, 55', lines: ['9'], score: 30 }, { id: '200', name: 'C/mno. Miranda, 5', lines: ['9'], score: 30 }], places: [], placesFirst: false };
        try {
            const out = await invoke(envelope(intent('SearchStreetIntent', { street: 'camino de miranda' })));
            assert.match(speechOf(out), /la 199, Camino Miranda, 55 y la 200, Camino Miranda, 5/);
            assert.doesNotMatch(speechOf(out), /C\/mno/);
        } finally {
            world.web.places = undefined;
        }
    });

    test('help offers favourites, nearby stops and a street', async () => {
        const out = await invoke(envelope(intent('AMAZON.HelpIntent')));
        const said = speechOf(out);
        assert.match(said, /favoritas/);
        assert.match(said, /cerca/);
        assert.match(said, /calle/);
    });

    test('name-free routing accepts the three new intents', async () => {
        const verdict = async (req: unknown) => (await invoke(envelope(req as any))).response.canFulfillIntent;
        assert.equal((await verdict(canFulfill('ListFavoritesIntent'))).canFulfill, 'YES');
        assert.equal((await verdict(canFulfill('NearbyStopsIntent'))).canFulfill, 'YES');
        assert.equal((await verdict(canFulfill('SearchStreetIntent', { street: 'Gran Vía' }))).canFulfill, 'YES');
        assert.equal((await verdict(canFulfill('SearchStreetIntent', { street: '?' }))).canFulfill, 'MAYBE');
    });
});

describe('CanFulfill never calls the bus services', () => {
    test('a name-free check does not fetch buses', async () => {
        const web = world.web.requests.length;
        const siri = world.siri.requests;
        await invoke(envelope(canFulfill('CheckAnyStopIntent', { stopNumber: '199' })));
        assert.equal(world.web.requests.length, web);
        assert.equal(world.siri.requests, siri);
    });
});

describe('ghost buses', () => {
    test('never said to be arriving, warned about, and no clock time on screen', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '300' }), { apl: true }));
        const speech = speechOf(out);
        assert.match(speech, /Línea 14 podría llegar en unos minutos, línea 3 en 3 a 6 minutos y línea 7 llega en/);
        assert.match(speech, /La línea 3 puede no pasar\./);
        assert.doesNotMatch(speech, /llegando/);
        const apl = JSON.stringify(out.response.directives[0].document);
        assert.ok(apl.includes('sin confirmar') && !apl.includes('llegando'));
    });
});

describe('"mi parada es esta"', () => {
    const say = async (userId: string, name: string, slots: Record<string, string> = {}) =>
        await invoke(envelope(intent(name, slots), { userId }));

    test('saves the stop just answered, even in a new session', async () => {
        const userId = 'amzn1.ask.account.THIS';
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '199' });
        const out = await say(userId, 'SaveThisStopIntent');
        assertWellFormed(out);
        assert.match(speechOf(out), /He guardado la parada 199/);
    });

    test('"esta" in the number slot means the same; "?" asks again', async () => {
        const userId = 'amzn1.ask.account.SLOT';
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '199' });
        assert.match(speechOf(await say(userId, 'AddStopIntent', { stopNumber: '?' })), /No he entendido/);
        assert.match(speechOf(await say(userId, 'AddStopIntent', { stopNumber: 'esta' })), /He guardado la parada 199/);
    });

    test('with nothing answered it asks for the number', async () => {
        const out = await say('amzn1.ask.account.NEW', 'SaveThisStopIntent');
        assertWellFormed(out);
        assert.equal(out.sessionAttributes?.pendingAction, 'save');
        assert.match(speechOf(out), /Qué número de parada/);
    });

    test('an unknown stop is not "esta"', async () => {
        const userId = 'amzn1.ask.account.GHOST';
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '9999' });
        assert.match(speechOf(await say(userId, 'SaveThisStopIntent')), /Qué número de parada/);
    });

    test('a failed check never leaves the previous stop as "esta"', async () => {
        const userId = 'amzn1.ask.account.STALE';
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '199' });
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '9999' });
        assert.match(speechOf(await say(userId, 'SaveThisStopIntent')), /Qué número de parada/);

        await say(userId, 'CheckAnyStopIntent', { stopNumber: '199' });
        world.web.mode = 'siri-down';
        try {
            await say(userId, 'CheckAnyStopIntent', { stopNumber: '41' });
        } finally {
            world.web.mode = 'ok';
        }
        assert.match(speechOf(await say(userId, 'SaveThisStopIntent')), /Qué número de parada/);
    });

    test('after several stops are offered nothing is guessed', async () => {
        const userId = 'amzn1.ask.account.MANY';
        await say(userId, 'CheckAnyStopIntent', { stopNumber: '199' });
        const list = await say(userId, 'SearchStreetIntent', { street: 'avenida de portugal' });
        assert.match(speechOf(list), /varias paradas/);
        assert.match(speechOf(await say(userId, 'SaveThisStopIntent')), /Qué número de parada/);
    });
});

describe('short answers, and choosing a line', () => {
    const at = async (userId: string, name: string, slots: Record<string, string> = {}, previous?: any, opts: object = {}) => {
        const out = await invoke(envelope(name === 'launch' ? { type: 'LaunchRequest' } : intent(name, slots),
            { userId, ...opts, ...(previous ? { newSession: false, attributes: previous.sessionAttributes } : {}) }));
        return { ...out, said: speechOf(out), open: out.response.shouldEndSession === false };
    };
    const ALL_60 = 'Parada 60, Plaza España. Línea 9 llega en 2 minutos, línea 14 en 7 minutos, línea 1 podría llegar en unos 8 minutos '
        + 'y línea 4 llega en 9 minutos. La línea 1 puede no pasar. También vienen las líneas 7 y 11. ¿Te digo alguna?';

    test('my stop: its name and the buses, nothing else', async () => {
        await at('short-a', 'AddStopIntent', { stopNumber: '55' });
        const out = await at('short-a', 'launch');
        assert.equal(out.said, 'En Camino Miranda 55, línea 9 llega en 2 minutos, línea 14 en 10 minutos y línea 9 en 23 minutos.');
        assert.equal(out.open, false);
    });

    test('one line at my stop: when, how near, and the one after', async () => {
        const out = await at('short-a', 'CheckLineIntent', { lineNumber: '9' });
        assert.equal(out.said, 'En Camino Miranda 55, línea 9 llega en 2 minutos. Ya está cerca, a 400 metros. El siguiente llega en 23 minutos.');
        const where = await at('short-a', 'ShowMapIntent', { lineNumber: '9' });
        assert.equal(where.said, out.said, '"por dónde va el 9" on a speaker');
    });

    test('two lines, one of them not due', async () => {
        const both = await at('short-a', 'CheckLineIntent', { lineNumber: '9', otherLineNumber: '14' });
        assert.equal(both.said, 'En Camino Miranda 55, línea 9 llega en 2 minutos, línea 14 en 10 minutos y línea 9 en 23 minutos.');
        const one = await at('short-a', 'CheckLineIntent', { lineNumber: '14', otherLineNumber: '4' });
        assert.match(one.said, /línea 14 llega en 10 minutos\. .*ningún autobús de la línea 4 previsto/);
    });

    test('many lines: the next bus of four, the rest by name, and a question', async () => {
        const out = await at('short-b', 'CheckAnyStopIntent', { stopNumber: '60' });
        assertWellFormed(out);
        assert.equal(out.said, ALL_60);
        assert.equal(out.open, true);
    });

    test('"la 7" after the question is the line, "la 199" the stop', async () => {
        const asked = await at('short-b', 'CheckAnyStopIntent', { stopNumber: '60' });
        const line = await at('short-b', 'StopNumberOnlyIntent', { stopNumber: '7' }, asked);
        assert.equal(line.said, 'Línea 7 llega en 12 minutos. El siguiente llega en 30 minutos.');
        assert.equal(line.open, false);
        const lost = await at('short-b', 'StopNumberOnlyIntent', { stopNumber: '1' }, asked);
        assert.match(lost.said, /^Línea 1 podría llegar en unos 8 minutos\. Todavía está lejos, a 2,3 kilómetros\. La línea 1 ha desaparecido/);
        const stop = await at('short-b', 'StopNumberOnlyIntent', { stopNumber: '199' }, asked);
        assert.match(stop.said, /^Parada 199, Plaza Mayor\./);
        assert.equal(stop.sessionAttributes.pendingAction, undefined);
    });

    test('"sí" reads the rest; "la línea 7" is about the stop just said, not the saved one', async () => {
        const asked = await at('short-a', 'CheckAnyStopIntent', { stopNumber: '60' });
        const yes = await at('short-a', 'AMAZON.YesIntent', {}, asked);
        assert.equal(yes.said, 'Línea 7 llega en 12 minutos, línea 11 en 15 minutos y línea 7 en 30 minutos.');
        assert.equal(yes.open, false);
        const line = await at('short-a', 'CheckLineIntent', { lineNumber: '7' }, asked);
        assert.match(line.said, /^Línea 7 llega en 12 minutos/);
    });

    test('on the live map the rest is on the screen: named, not asked', async () => {
        const out = await at('short-c', 'CheckAnyStopIntent', { stopNumber: '60' }, undefined, { apl: true, viewport: { pixelWidth: 1280, pixelHeight: 800, dpi: 160 } });
        assert.equal(out.said, ALL_60.replace(' ¿Te digo alguna?', ''));
        assert.equal(out.response.shouldEndSession, undefined);
        assert.equal(out.sessionAttributes.pendingAction, undefined);
    });
});
