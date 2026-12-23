/** The skill in every locale it has a voice model for. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { canFulfill, envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';

const MODELS = new URL('../skill-package/interactionModels/custom/', import.meta.url);
const read = (url: URL) => JSON.parse(readFileSync(url, 'utf8'));
const locales = readdirSync(MODELS).map(f => f.replace('.json', ''));
const handlerSource = readFileSync(new URL('../src/handlers/index.ts', import.meta.url), 'utf8');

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

describe('voice models', () => {
    test('the manifest and the models list the same locales', () => {
        const { manifest } = read(new URL('../skill-package/skill.json', import.meta.url));
        assert.deepEqual(Object.keys(manifest.publishingInformation.locales).sort(), [...locales].sort());
    });

    for (const locale of locales) {
        test(`${locale}: samples are unique, slots declared, intents handled`, () => {
            const seen = new Map<string, string>();
            for (const { name, slots = [], samples } of read(new URL(`${locale}.json`, MODELS)).interactionModel.languageModel.intents) {
                if (!name.startsWith('AMAZON.') && !name.startsWith('Search')) {
                    assert.ok(handlerSource.includes(`'${name}'`), `${name} has no handler`);
                }
                for (const sample of samples as string[]) {
                    assert.equal(seen.get(sample), undefined, `"${sample}" is in ${seen.get(sample)} and ${name}`);
                    seen.set(sample, name);
                    for (const [, slot] of sample.matchAll(/\{(\w+)\}/g)) {
                        assert.ok(slots.some((s: { name: string }) => s.name === slot), `"${sample}": ${slot} not declared`);
                    }
                    assert.doesNotMatch(sample.replace(/\{\w+\}/g, ''), /[0-9.,;:!?¿¡"]/, sample);
                }
            }
        });
    }
});

describe('answers in the language of the device', () => {
    const cases: [string, RegExp, RegExp][] = [
        ['en-GB', /^Stop 199, /, /I have saved stop 199/],
        ['en-US', /^Stop 199, /, /I have saved stop 199/],
        ['fr-FR', /^Arrêt 199, /, /J’ai enregistré l’arrêt 199/],
        ['de-DE', /^Haltestelle 199, /, /Ich habe Haltestelle 199/],
        ['it-IT', /^Fermata 199, /, /Ho salvato la fermata 199/],
        ['pt-BR', /^Parada 199, .*A linha 2 está chegando, a linha 4 chega em 3 minutos, a linha 1 em 5 a 9 minutos e/, /Salvei a parada 199/],
    ];
    for (const [locale, stop, saved] of cases) {
        test(locale, async () => {
            const say = async (request: any) => {
                const body = envelope(request, { userId: `user-${locale}`, apl: true }) as any;
                body.request.locale = locale;
                return await invoke(body);
            };
            const arrivals = await say(intent('CheckAnyStopIntent', { stopNumber: '199' }));
            assert.match(speechOf(arrivals), stop);
            assert.match(speechOf(arrivals), /<lang xml:lang="es-ES">Plaza Mayor<\/lang>/);
            assert.doesNotMatch(speechOf(arrivals), /llega|Línea|minutos en/);
            assert.doesNotMatch(JSON.stringify([arrivals.response.directives, arrivals.response.card]), /<lang|llegando|Próximas/);

            const save = await say(intent('SaveThisStopIntent'));
            assert.match(speechOf(save), saved);
            assert.doesNotMatch(JSON.stringify([save.response.directives, save.response.card]), /<lang/);

            for (const request of [intent('AMAZON.HelpIntent'), intent('CheckAnyStopIntent', { stopNumber: '9999' }), intent('ListFavoritesIntent')]) {
                const out = await say(request);
                assert.doesNotMatch(speechOf(out), /autobús|autobuses|Todavía|No encuentro/);
            }
        });
    }
});

describe('one line', () => {
    const say = async (userId: string, name: string, slots: Record<string, string> = {}, attributes?: object) =>
        await invoke(envelope(intent(name, slots), { userId, ...(attributes ? { attributes, newSession: false } : {}) }));

    test('at the stop said, only that line', async () => {
        const out = await say('line-a', 'CheckLineIntent', { lineNumber: '4', stopNumber: '199' });
        assert.match(speechOf(out), /Línea 4 /);
        assert.doesNotMatch(speechOf(out), /Línea (1|2|13) /);
    });

    test('with no stop it asks, and the answer keeps the line', async () => {
        const asked = await say('line-b', 'CheckLineIntent', { lineNumber: '4' });
        assert.match(speechOf(asked), /En qué parada esperas la línea 4/);
        const out = await say('line-b', 'StopNumberOnlyIntent', { stopNumber: '199' }, asked.sessionAttributes);
        assert.match(speechOf(out), /Línea 4 /);
        assert.doesNotMatch(speechOf(out), /Línea 13 /);
    });

    test('"parada 199" as the answer keeps the line, once', async () => {
        const asked = await say('line-d', 'CheckLineIntent', { lineNumber: '4' });
        const out = await say('line-d', 'CheckAnyStopIntent', { stopNumber: '199' }, asked.sessionAttributes);
        assert.match(speechOf(out), /Línea 4 /);
        assert.doesNotMatch(speechOf(out), /Línea 13 /);
        assert.equal(out.sessionAttributes?.lines, undefined);
    });

    test('name-free: a line with no stop can be answered', async () => {
        const out = await invoke(envelope(canFulfill('CheckLineIntent', { lineNumber: '4', stopNumber: '' })));
        assert.equal(out.response.canFulfillIntent.canFulfill, 'YES');
    });

    test('uses the saved stop, and says when the line is not due', async () => {
        await say('line-c', 'AddStopIntent', { stopNumber: '199' });
        const out = await say('line-c', 'CheckLineIntent', { lineNumber: '9' });
        assert.match(speechOf(out), /ningún autobús de la línea 9/);
        assert.doesNotMatch(speechOf(out), /Línea 4 /);
    });
});

describe('the live map in another language', () => {
    test('en-GB: the screen and its refresh have no Spanish texts', async () => {
        const show = async (request: any) => {
            const body = envelope(request, { userId: 'map-en', apl: true, viewport: { pixelWidth: 1280, pixelHeight: 800, dpi: 160 } }) as any;
            body.request.locale = 'en-GB';
            return await invoke(body);
        };
        const spanish = /Próximos|Guardar|Mapa de la red|En directo|Sin autobuses|autobuses circulando|Pausado|llegando/;

        const out = await show(intent('CheckAnyStopIntent', { stopNumber: '199' }));
        const directive = out.response.directives[0];
        assert.match(JSON.stringify(directive.document), /Next buses/);
        assert.doesNotMatch(JSON.stringify(directive.document), spanish);

        const [event] = directive.document.onMount;
        const tick = await show({ type: 'Alexa.Presentation.APL.UserEvent', requestId: 'tick', arguments: event.arguments });
        assert.equal(tick.response.directives[0].type, 'Alexa.Presentation.APL.ExecuteCommands');
        assert.doesNotMatch(JSON.stringify(tick.response.directives), spanish);
    });
});
