/**
 * The skill's page in the store: the limits the Developer Console shows, and that every phrase it
 * tells people to say is one the interaction model of that language knows.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path: string) => JSON.parse(fs.readFileSync(new URL(`../skill-package/${path}`, import.meta.url), 'utf8'));
const { locales } = read('skill.json').manifest.publishingInformation;

/** What goes between the name of the skill and the request, where the model does not carry it. */
const LINKS = /^(for|nach|si|que) /;
const OPEN = /^(abre|abre la skill|open|ouvre|öffne|apri|abrir)$/;

function samplePatterns(locale: string): RegExp[] {
    const { intents } = read(`interactionModels/custom/${locale}.json`).interactionModel.languageModel;
    return intents.flatMap((i: { samples: string[] }) => i.samples).map((sample: string) => new RegExp(
        `^${sample.toLowerCase().replace(/\{street\}/g, '.+').replace(/\{\w+\}/g, '[\\p{L}\\d]+')}$`, 'u'));
}

for (const [locale, listing] of Object.entries<any>(locales)) {
    describe(`store page, ${locale}`, () => {
        const patterns = samplePatterns(locale);
        const known = (phrase: string) => {
            const invoked = /^Alexa, (.+?)(?: (?:a|à|ao))? ?Bus Salamanca ?(.*)$/.exec(phrase);
            if (invoked && !invoked[2]) return OPEN.test(invoked[1]);
            const request = (invoked ? invoked[2] : phrase).toLowerCase();
            return [request, request.replace(LINKS, '')].some(text => patterns.some(p => p.test(text)));
        };

        test('fits the limits of the console', () => {
            assert.ok(listing.name.length <= 50);
            assert.ok(listing.summary.length <= 160, `summary: ${listing.summary.length}`);
            assert.ok(listing.description.length <= 4000, `description: ${listing.description.length}`);
            assert.ok((listing.updatesDescription ?? '').length <= 2000);
            assert.equal(listing.examplePhrases.length, 3);
            // The console counts words, not entries.
            const words = listing.keywords.join(' ').split(' ').length;
            assert.ok(words <= 30, `keywords: ${words}`);
        });

        test('every phrase it suggests is in the model', () => {
            const quoted = [...`${listing.description}\n${listing.updatesDescription ?? ''}`.matchAll(/"([^"]+)"/g)].map(m => m[1]);
            // An answer of the skill, not something to say.
            const phrases = [...listing.examplePhrases, ...quoted].filter(p => p !== 'en 5 a 9 minutos');
            assert.deepEqual(phrases.filter(p => !known(p)), []);
        });
    });
}
