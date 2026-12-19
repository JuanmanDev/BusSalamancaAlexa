import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStopNumber } from '../src/utils/StopNumberParser.ts';

const CASES: [string | undefined | null, number | null][] = [
    ['199', 199],
    ['parada 199', 199],
    ['la 199', 199],
    ['199.', 199],
    ['1 9 9', 199],
    ['1, 9, 9', 199],
    ['la 199 a las 8', 199],
    ['ciento noventa y nueve', 199],
    ['la parada número ciento noventa y nueve', 199],
    ['uno nueve nueve', 199],
    ['uno, nueve, nueve', 199],
    ['cero cuatro uno', 41],
    ['dos cero tres', 203],
    ['doscientos tres', 203],
    ['cuarenta y uno', 41],
    ['veintidós', 22],
    ['dieciséis', 16],
    ['uno', 1],
    ['one nine nine', 199],
    ['one hundred ninety nine', 199],
    ['?', null],
    ['', null],
    [undefined, null],
    [null, null],
    ['plaza mayor', null],
];

for (const [input, expected] of CASES) {
    test(`${JSON.stringify(input)} → ${expected}`, () => {
        assert.equal(parseStopNumber(input), expected);
    });
}
