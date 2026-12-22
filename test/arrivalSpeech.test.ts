import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrivalsSentence, closuresSentence, whenPhrase, whenShort } from '../src/utils/ArrivalSpeech.ts';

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
    assert.equal(arrivalsSentence(many, 2), 'Línea 1 está llegando. Línea 2 llega en 3 minutos.');
});

test('street closures along the route: named once, at most two', () => {
    assert.equal(closuresSentence([{ closures: [] }, {}]), '');
    assert.equal(closuresSentence([{ closures: ['C/ Toro'] }, { closures: ['C/ Toro'] }]), 'Hay un corte de tráfico en Calle Toro: puede haber desvíos.');
    assert.equal(closuresSentence([{ closures: ['A', 'B'] }, { closures: ['C'] }]), 'Hay cortes de tráfico en A y B y 1 más: puede haber desvíos.');
});
