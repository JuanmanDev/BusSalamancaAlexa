import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en } from '../src/i18n/en.ts';
import { arrivalsList, arrivalsSentence, chooseSpoken, closuresSentence, distanceSentence, doubtSentence, rowTiming, whenPhrase, whenShort } from '../src/utils/ArrivalSpeech.ts';

test('exact minutes', () => {
    assert.equal(whenPhrase({ minutesRemaining: 7 }), 'llega en 7 minutos');
    assert.equal(whenPhrase({ minutesRemaining: 1 }), 'llega en 1 minuto');
    assert.equal(whenPhrase({ minutesRemaining: 0 }), 'está llegando');
    assert.equal(whenShort({ minutesRemaining: 7 }), '7 min');
});

test('approximate minutes are said as such, never as an exact minute', () => {
    assert.equal(whenPhrase({ minutesRemaining: 12, approximate: true }), 'llega en unos 12 minutos');
    assert.equal(whenShort({ minutesRemaining: 12, approximate: true }), 'unos 12 min');
});

test('a range wins over the single minute', () => {
    assert.equal(whenPhrase({ minutesRemaining: 7, minutesLow: 5, minutesHigh: 9, approximate: true }), 'llega en 5 a 9 minutos');
    assert.equal(whenPhrase({ minutesRemaining: 1, minutesLow: 0, minutesHigh: 3, approximate: true }), 'llega en menos de 3 minutos');
    assert.equal(whenShort({ minutesRemaining: 7, minutesLow: 5, minutesHigh: 9 }), '5 a 9 min');
});

test('a degenerate range is not a range', () => {
    assert.equal(whenPhrase({ minutesRemaining: 4, minutesLow: 4, minutesHigh: 4 }), 'llega en 4 minutos');
});

test('no symbols a voice would stumble on', () => {
    for (const a of [{ minutesRemaining: 7, approximate: true }, { minutesRemaining: 7, minutesLow: 5, minutesHigh: 9 }]) {
        assert.doesNotMatch(whenShort(a) + whenPhrase(a), /[≈–→~]/);
    }
});

test('sentence caps the number of buses read out', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ lineId: String(i + 1), minutesRemaining: i * 3 }));
    assert.equal(arrivalsSentence(many, 2), 'Línea 1 está llegando y línea 2 llega en 3 minutos.');
});

test('the verb is said once, and never borrowed between a sure bus and an unsure one', () => {
    const list = [
        { lineId: '9', minutesRemaining: 2 }, { lineId: '14', minutesRemaining: 4, status: 'doubtful' as const },
        { lineId: '3', minutesRemaining: 6, status: 'lost' as const }, { lineId: '1', minutesRemaining: 8 }, { lineId: '4', minutesRemaining: 9 },
    ];
    assert.equal(arrivalsList(list), 'línea 9 llega en 2 minutos, línea 14 podría llegar en unos 4 minutos, línea 3 en unos 6 minutos, '
        + 'línea 1 llega en 8 minutos y línea 4 en 9 minutos');
    assert.equal(arrivalsList(list.slice(3), en), 'line 1 arrives in 8 minutes and line 4 in 9 minutes');
});

test('up to four buses are all read; with more, the next of each line', () => {
    const buses = (...lines: string[]) => lines.map(lineId => ({ lineId }));
    assert.deepEqual(chooseSpoken(buses('9', '14', '9')), { spoken: buses('9', '14', '9'), otherLines: [] });
    assert.deepEqual(chooseSpoken(buses('9', '9', '14', '9', '14')), { spoken: buses('9', '14'), otherLines: [] });
    assert.deepEqual(chooseSpoken(buses('9', '9', '1', '2', '3', '4', '4')), { spoken: buses('9', '1', '2', '3'), otherLines: ['4'] });
});

test('how far the bus is: only what is known and agrees with the minutes', () => {
    assert.equal(distanceSentence({ minutesRemaining: 2, metersAway: 400 }), 'Ya está cerca, a 400 metros.');
    assert.equal(distanceSentence({ minutesRemaining: 4, metersAway: 900 }), 'Está a 900 metros.');
    assert.equal(distanceSentence({ minutesRemaining: 12, metersAway: 3200 }), 'Todavía está lejos, a 3,2 kilómetros.');
    assert.equal(distanceSentence({ minutesRemaining: 18, metersAway: 200 }), '', 'waiting at the terminus is not near');
    assert.equal(distanceSentence({ minutesRemaining: 0, metersAway: 100 }), '', '"está llegando" already says it');
    assert.equal(distanceSentence({ minutesRemaining: 3, metersAway: 400, status: 'doubtful' }), 'Está a 400 metros.');
    assert.equal(distanceSentence({ minutesRemaining: 2, metersAway: null }), '');
    assert.equal(distanceSentence({ minutesRemaining: 2 }), '');
});

test('street closures along the route: named once, at most two', () => {
    assert.equal(closuresSentence([{ closures: [] }, {}]), '');
    assert.equal(closuresSentence([{ closures: ['C/ Toro'] }, { closures: ['C/ Toro'] }]), 'Hay un corte de tráfico en Calle Toro: puede haber desvíos.');
    assert.equal(closuresSentence([{ closures: ['A', 'B'] }, { closures: ['C'] }]), 'Hay cortes de tráfico en A y B y 1 más: puede haber desvíos.');
});

test('a doubtful or lost bus is never said to be arriving', () => {
    for (const status of ['doubtful', 'lost'] as const) {
        for (const a of [
            { minutesRemaining: 0, status },
            { minutesRemaining: 1, status },
            { minutesRemaining: 2, minutesLow: 0, minutesHigh: 5, status },
        ]) {
            assert.match(whenPhrase(a), /^podría llegar/);
            assert.match(whenShort(a), /sin confirmar$/);
            assert.doesNotMatch(whenPhrase(a) + whenShort(a), /llegando/);
        }
    }
    const range = { minutesRemaining: 4, minutesLow: 3, minutesHigh: 6, status: 'doubtful' as const };
    assert.equal(whenPhrase(range), 'podría llegar en 3 a 6 minutos');
    assert.equal(whenShort(range), '3 a 6 min, sin confirmar');
    assert.equal(whenPhrase({ minutesRemaining: 0, status: 'lost' }), 'podría llegar en unos minutos');
    assert.equal(whenShort({ minutesRemaining: 0, status: 'lost' }), 'sin confirmar');
});

test('screen rows: no clock time beside a doubtful or lost bus', () => {
    assert.deepEqual(rowTiming({ minutesRemaining: 4, status: 'lost' }), { when: 'unos 4 min', clock: 'sin confirmar' });
    assert.deepEqual(rowTiming({ minutesRemaining: 0, status: 'doubtful' }), { when: 'sin confirmar', clock: '' });
    assert.match(rowTiming({ minutesRemaining: 4, status: 'ok' }).clock, /^\d{2}:\d{2}$/);
});

test('the warning for doubtful and lost buses', () => {
    assert.equal(doubtSentence([{ lineId: '2' }, { lineId: '4', status: 'ok' }]), '');
    assert.equal(doubtSentence([{ lineId: '14', status: 'doubtful' }]),
        'Ojo con la línea 14: la hora oficial no cuadra con la posición del autobús, así que es un cálculo aproximado.');
    assert.equal(doubtSentence([{ lineId: '14', status: 'lost' }]),
        'La línea 14 ha desaparecido de la lista oficial sin que la hayamos visto llegar: puede tardar más o no pasar.');
    assert.equal(doubtSentence([
        { lineId: '1', status: 'doubtful' }, { lineId: '2', status: 'doubtful' }, { lineId: '3', status: 'doubtful' },
        { lineId: '3', status: 'lost' }, { lineId: '4', status: 'lost' },
    ]), 'Ojo con las líneas 1 y 2: la hora oficial no cuadra con la posición de los autobuses, así que es un cálculo aproximado. '
        + 'Las líneas 3 y 4 han desaparecido de la lista oficial sin que las hayamos visto llegar: pueden tardar más o no pasar.');
});
