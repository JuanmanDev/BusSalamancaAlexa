/**
 * Abbreviations: the catalogue writes "C/mno. Miranda, 55"; people say "camino de Miranda".
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expandStopName, placeHouseNumber, placeTokens, placeType, placeTypes, rankStopsByName, spokenStopName } from '../src/utils/stopNames.ts';
import { searchStops } from '../src/utils/stopSearch.ts';

describe('stop names', () => {
    test('the skill and the website share one copy of the rules', () => {
        const skill = readFileSync(new URL('../src/utils/stopNames.ts', import.meta.url), 'utf8');
        const web = readFileSync(new URL('../web/shared/utils/stopNames.ts', import.meta.url), 'utf8');
        assert.equal(web, skill, 'copy src/utils/stopNames.ts over web/shared/utils/stopNames.ts');
    });

    test('abbreviations are written out', () => {
        assert.equal(expandStopName('C/mno. Miranda, 55'), 'Camino Miranda, 55');
        assert.equal(expandStopName('C/ Gran Vía, 38'), 'Calle Gran Vía, 38');
        assert.equal(expandStopName('C/Antonio Llorente Maldonado, 21'), 'Calle Antonio Llorente Maldonado, 21');
        assert.equal(expandStopName('Avda. De Los Maristas, 1'), 'Avenida de los Maristas, 1');
        assert.equal(expandStopName('AV. Obispo Sancho de Castilla, s/n'), 'Avenida Obispo Sancho de Castilla, s/n');
        assert.equal(expandStopName('Pº. Canalejas, 12'), 'Paseo Canalejas, 12');
        assert.equal(expandStopName('Pº San Gregorio, s/n'), 'Paseo San Gregorio, s/n');
        assert.equal(expandStopName('Pza. España, 7'), 'Plaza España, 7');
        assert.equal(expandStopName('Ctra. Ledesma, fren. 52'), 'Carretera Ledesma, frente al 52');
        assert.equal(expandStopName('Gta. Ruta de la Plata, s/n'), 'Glorieta Ruta de la Plata, s/n');
        assert.equal(expandStopName('Avda. Filiberto Villalobos, fren.129'), 'Avenida Filiberto Villalobos, frente al 129');
        assert.equal(expandStopName('C/ Pontevedra, fren. 22'), 'Calle Pontevedra, frente al 22');
        assert.equal(expandStopName('Plaza Mayor'), 'Plaza Mayor');
    });

    test('Alexa reads them as words', () => {
        assert.equal(spokenStopName('Pº. Los Madroños, s/n'), 'Paseo Los Madroños, sin número');
        assert.equal(spokenStopName('Avda. Juan Pablo II, frente 46'), 'Avenida Juan Pablo segundo, frente al 46');
        assert.equal(spokenStopName('Avda. Alfonso IX de León, fren. 34'), 'Avenida Alfonso noveno de León, frente al 34');
        assert.equal(spokenStopName('Avda. Carlos I, fren. 29'), 'Avenida Carlos primero, frente al 29');
        assert.equal(spokenStopName('C/ Gran Vía, 5'), 'Calle Gran Vía, 5');
        assert.equal(spokenStopName('Eco-Raya'), 'Eco Raya');
    });

    test('what identifies a street, however it is written or said', () => {
        assert.deepEqual(placeTokens('C/mno. Miranda, 55'), ['miranda']);
        assert.deepEqual(placeTokens('Calle Camino de Miranda'), ['miranda']);
        assert.deepEqual(placeTokens('la calle del Pico de Jálama'), ['pico', 'jalama']);
        assert.deepEqual(placeTokens('camino de miranda 55'), ['miranda']);
        assert.deepEqual(placeTokens('juan pablo segundo'), ['juan', 'pablo', '2']);
        assert.deepEqual(placeTokens('Avda. Juan Pablo II, 12'), ['juan', 'pablo', '2']);
        assert.deepEqual(placeTokens('Calle La Paz'), ['paz']);
        assert.equal(placeType('la calle del Pico'), 'calle');
        assert.equal(placeType('Pº. Canalejas'), 'paseo');
        assert.equal(placeType('C/no Miranda'), 'camino');
        assert.equal(placeType('Gran Vía'), null);
        assert.equal(placeHouseNumber('Avda. Lasalle, fren. 95'), 95);
        assert.equal(placeHouseNumber('camino de miranda 55'), 55);
        assert.equal(placeHouseNumber('Calle Gran Vía 40, 3ºB'), 40);
        assert.equal(placeHouseNumber('Pº. Los Madroños, s/n'), null);
        // Alexa may write a number in words.
        assert.equal(placeHouseNumber('camino de miranda cincuenta y cinco'), 55);
        assert.deepEqual(placeTokens('camino de miranda cincuenta y cinco'), ['miranda']);
        assert.equal(placeHouseNumber('gran via cuarenta'), 40);
        assert.deepEqual(placeTokens('gran via cuarenta'), ['gran', 'via']);
        assert.equal(placeHouseNumber('calle toro ciento veinte'), 120);
        assert.deepEqual(placeTypes('Calle Camino de Miranda'), ['calle', 'camino']);
    });

    const CATALOGUE = [
        { id: '199', name: 'C/mno. Miranda, 55' },
        { id: '200', name: 'C/mno. Miranda, 5' },
        { id: '3', name: 'Pza. España, 7' },
        { id: '26', name: 'Avda. Reyes de España, 23' },
        { id: '13', name: 'Avda. Juan Pablo II, 12' },
        { id: '222', name: 'C/ Gran Vía, 38' },
    ];

    test('search finds stops under any abbreviation, nearest house number first', () => {
        assert.deepEqual(searchStops(CATALOGUE as any, 'camino de miranda 55', 3).map(s => s.id), ['199', '200']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'c/no miranda 5', 3).map(s => s.id), ['200', '199']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'parada de la calle gran via', 3).map(s => s.id), ['222']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'juan pablo segundo', 3).map(s => s.id), ['13']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'plaza españa', 3).map(s => s.id), ['3', '26']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'grand via', 3).map(s => s.id), ['222'], 'one letter misheard');
        assert.deepEqual(searchStops(CATALOGUE as any, '199', 3).map(s => s.id), ['199']);
        assert.deepEqual(searchStops(CATALOGUE as any, 'camino de miranda cincuenta y cinco', 3).map(s => s.id), ['199', '200']);
        assert.deepEqual(rankStopsByName(CATALOGUE, 'calle que no existe', 3), []);
    });
});
