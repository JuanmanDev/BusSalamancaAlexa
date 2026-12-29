import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ArrivalModel, DEFAULT_CONFIG, horizonBucket, normaliseDirection, type ErrorSample } from '../server/utils/arrivalModel.ts'

const MIN = 60_000
// A Tuesday at 10:00 in Salamanca (laborable)
const T0 = Date.parse('2027-01-12T10:00:00+01:00')
// A Saturday at 10:00
const SAT = Date.parse('2027-01-16T10:00:00+01:00')

const iso = (ms: number) => new Date(ms).toISOString()
const bus = (line: string, vehicle: string, expectedMs: number, distance: number | null, destination = 'Puente Ladrillo') =>
    ({ lineId: line, vehicleRef: vehicle, expectedArrivalTime: iso(expectedMs), distance, destination })

/** Feed n arrivals that come `errorS` seconds after what SIRI predicted `horizonMin` ahead. */
function teach(model: ArrivalModel, n: number, opts: { line?: string, stop?: string, errorS: number | ((i: number) => number), horizonMin?: number, start?: number, destination?: string }) {
    const start = opts.start ?? T0
    for (let i = 0; i < n; i++) {
        const err = typeof opts.errorS === 'function' ? opts.errorS(i) : opts.errorS
        const sample: ErrorSample = {
            at: start + i * 3 * MIN, lineId: opts.line ?? '4', stopId: opts.stop ?? '41',
            direction: normaliseDirection(opts.destination ?? 'Puente Ladrillo'), horizonMin: opts.horizonMin ?? 6, errorS: err,
        }
        model.record(sample)
    }
}

test('horizon buckets', () => {
    assert.equal(horizonBucket(0), 0)
    assert.equal(horizonBucket(1.9), 0)
    assert.equal(horizonBucket(4), 1)
    assert.equal(horizonBucket(7), 2)
    assert.equal(horizonBucket(15), 3)
    assert.equal(horizonBucket(40), 4)
})

test('a bus that reaches the stop gives the error of every earlier prediction', () => {
    const m = new ArrivalModel()
    // SIRI says 10:06 all along; the bus is 40 m past the stop at 10:07:00 → arrived ≈ 10:06:52
    m.observe('41', [bus('4', 'v1', T0 + 6 * MIN, 2500)], T0)
    m.observe('41', [bus('4', 'v1', T0 + 6 * MIN, 900)], T0 + 3 * MIN)
    const [d] = m.observe('41', [bus('4', 'v1', T0 + 6 * MIN, -40)], T0 + 7 * MIN)
    assert.ok(d, 'arrival detected')
    assert.equal(d.how, 'at-stop')
    assert.equal(d.arrivedAt, T0 + 7 * MIN - 8_000)
    assert.equal(d.samples.length, 2) // one prediction made 6 min ahead, one 3 min ahead
    for (const s of d.samples) assert.equal(s.errorS, 52)
    // not tracked again while it lingers in the list
    assert.equal(m.observe('41', [bus('4', 'v1', T0 + 6 * MIN, -120)], T0 + 7.5 * MIN).length, 0)
})

test('first seen already at the stop: nothing to learn', () => {
    const m = new ArrivalModel()
    assert.equal(m.observe('41', [bus('4', 'v9', T0, 5)], T0).length, 0)
    assert.equal(m.stats().samples, 0)
})

test('a bus that drops off the list right when due counts as arrived, between the two looks', () => {
    const m = new ArrivalModel()
    m.observe('41', [bus('2', 'v2', T0 + 4 * MIN, null)], T0)
    m.observe('41', [bus('2', 'v2', T0 + 60_000, null)], T0 + 30_000)
    const [d] = m.observe('41', [], T0 + 70_000)
    assert.equal(d?.how, 'vanished')
    assert.equal(d?.arrivedAt, T0 + 60_000) // predicted time falls between the looks
})

test('a bus that vanishes after a long gap teaches nothing', () => {
    const m = new ArrivalModel()
    m.observe('41', [bus('2', 'v3', T0 + 60_000, null)], T0)
    assert.equal(m.observe('41', [], T0 + 5 * MIN).length, 0)
})

test('without history: SIRI as is, "approx." only far ahead', () => {
    const m = new ArrivalModel()
    const near = m.predict({ stopId: '41', lineId: '4', expectedMs: T0 + 5 * MIN, now: T0 })
    assert.equal(near.basis, 'siri')
    assert.equal(near.arrivalTime, iso(T0 + 5 * MIN))
    assert.equal(near.approximate, false)
    assert.equal(near.correctionSeconds, 0)
    const far = m.predict({ stopId: '41', lineId: '4', expectedMs: T0 + 18 * MIN, now: T0 })
    assert.equal(far.approximate, true)
    assert.equal(far.earliest, null)
})

test('learns a systematic delay for a line at a stop', () => {
    const m = new ArrivalModel()
    teach(m, 40, { errorS: i => 120 + ((i % 5) - 2) * 6 }) // ~2 min late, small noise
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    assert.equal(p.basis, 'history')
    assert.ok(Math.abs(p.correctionSeconds - 120) <= 6, `correction ${p.correctionSeconds}`)
    assert.equal(p.approximate, false)
    assert.equal(Math.round((Date.parse(p.arrivalTime) - T0) / MIN), 8)
})

test('a few samples at one stop do not outvote the line', () => {
    const m = new ArrivalModel()
    teach(m, 100, { stop: '90', errorS: 0 }) // the line is on time elsewhere
    teach(m, 5, { stop: '41', errorS: 300 }) // five late buses at stop 41
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    assert.ok(p.correctionSeconds > 60 && p.correctionSeconds < 200, `shrunk correction ${p.correctionSeconds}`)
})

test('wide spread: a range and "approx.", the arrival inside it', () => {
    const m = new ArrivalModel()
    teach(m, 60, { errorS: i => ((i * 37) % 601) - 300 }) // anywhere from 5 min early to 5 min late
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    assert.equal(p.approximate, true)
    assert.ok(p.earliest && p.latest)
    assert.ok(Date.parse(p.earliest!) <= Date.parse(p.arrivalTime) && Date.parse(p.arrivalTime) <= Date.parse(p.latest!))
    assert.ok(Date.parse(p.earliest!) >= T0, 'never earlier than now')
})

test('working days and Saturdays are learned apart', () => {
    const m = new ArrivalModel()
    teach(m, 40, { errorS: 180, start: T0 })
    teach(m, 40, { errorS: 0, start: SAT })
    const weekday = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    const saturday = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: SAT + 6 * MIN, now: SAT })
    assert.ok(weekday.correctionSeconds > 150, `weekday ${weekday.correctionSeconds}`)
    assert.ok(saturday.correctionSeconds < 30, `saturday ${saturday.correctionSeconds}`)
})

test('corrections are capped and a due bus is not moved', () => {
    const m = new ArrivalModel()
    teach(m, 40, { errorS: 1100, horizonMin: 6 })
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    assert.equal(p.correctionSeconds, DEFAULT_CONFIG.maxCorrectionS)
    const due = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 10_000, now: T0 })
    assert.equal(due.correctionSeconds, 0)
})

test('kept-from-earlier buses are always "approx."', () => {
    const m = new ArrivalModel()
    const p = m.predict({ stopId: '41', lineId: '4', expectedMs: T0 + 3 * MIN, now: T0, isEstimate: true })
    assert.equal(p.approximate, true)
    assert.equal(p.basis, 'estimate')
})

test('saved and loaded, it predicts the same', () => {
    const m = new ArrivalModel()
    teach(m, 40, { errorS: i => 90 + (i % 7) * 10 })
    const copy = ArrivalModel.fromJSON(JSON.parse(JSON.stringify(m.toJSON())))
    const q = { stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 + 2 * 3600_000 }
    assert.deepEqual(copy.predict(q), m.predict(q))
})

test('old history ages out', () => {
    const m = new ArrivalModel()
    teach(m, 40, { errorS: 200, start: T0 - 40 * 24 * 3600_000 })
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: T0 + 6 * MIN, now: T0 })
    assert.equal(p.basis, 'siri')
})

test('evaluation: predicted before learned, and better than SIRI when SIRI is biased', () => {
    const m = new ArrivalModel()
    // 60 buses, each seen 6 min ahead and arriving 2 min later than SIRI said
    for (let i = 0; i < 60; i++) {
        const t = T0 + i * 4 * MIN
        const v = `v${i}`
        m.observe('41', [bus('4', v, t + 6 * MIN, 2000)], t)
        m.observe('41', [bus('4', v, t + 6 * MIN, 600)], t + 5 * MIN)
        m.observe('41', [bus('4', v, t + 6 * MIN, 0)], t + 8 * MIN)
    }
    const ev = m.stats().evaluation!
    assert.ok(ev.predictions >= 100)
    assert.equal(ev.siriMeanAbsErrorS, 120)
    assert.ok(ev.modelMeanAbsErrorS < 40, `model MAE ${ev.modelMeanAbsErrorS}`)
})

/** One arrival today: the samples one bus gives (a prediction per horizon), all `errorS` late. */
function arrivalToday(model: ArrivalModel, at: number, opts: { line?: string, stop?: string, errorS: number, horizons?: number[] }) {
    model.learn((opts.horizons ?? [3, 8, 15]).map(h => ({
        at, lineId: opts.line ?? '4', stopId: opts.stop ?? '41',
        direction: normaliseDirection('Puente Ladrillo'), horizonMin: h, errorS: opts.errorS * (h / 8),
    })))
}

test('today: a line running late in the last hour shifts its predictions, other lines not', () => {
    const m = new ArrivalModel()
    // The usual: on time.
    teach(m, 30, { line: '4', errorS: 0, horizonMin: 8, start: T0 - 7 * 24 * 60 * MIN })
    teach(m, 30, { line: '7', errorS: 0, horizonMin: 8, start: T0 - 7 * 24 * 60 * MIN })
    const now = T0 + 60 * MIN
    // Today, line 4 runs 2 min late on 8-minute predictions, at different stops.
    arrivalToday(m, now - 40 * MIN, { errorS: 120, stop: '41' })
    arrivalToday(m, now - 25 * MIN, { errorS: 120, stop: '103' })
    arrivalToday(m, now - 10 * MIN, { errorS: 120, stop: '34' })

    const p4 = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: now + 8 * MIN, now })
    // 15 s/min of horizon × 8 min × 3/(3+3) = 60 s
    assert.equal(p4.liveSeconds, 60)
    assert.equal(p4.correctionSeconds, 60)
    assert.equal(p4.basis, 'history')

    const p7 = m.predict({ stopId: '41', lineId: '7', destination: 'Puente Ladrillo', expectedMs: now + 8 * MIN, now })
    assert.equal(p7.liveSeconds, 0)

    assert.deepEqual(m.stats().today, [{ lineId: '4', secondsAt10Min: 75 }])
})

test('today: one bus is one reading, not one per prediction it made', () => {
    const m = new ArrivalModel()
    const now = T0 + 60 * MIN
    // Two buses, five horizons each: still two arrivals, below the three needed.
    arrivalToday(m, now - 20 * MIN, { errorS: 120, horizons: [1, 3, 8, 15, 30] })
    arrivalToday(m, now - 10 * MIN, { errorS: 120, horizons: [1, 3, 8, 15, 30] })
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: now + 8 * MIN, now })
    assert.equal(p.liveSeconds, 0)
    assert.equal(p.basis, 'siri')
})

test('today: after an hour it no longer counts, and it never looks ahead in time', () => {
    const m = new ArrivalModel()
    const now = T0 + 60 * MIN
    for (const ago of [40, 25, 10]) arrivalToday(m, now - ago * MIN, { errorS: 120 })
    const later = now + 61 * MIN
    assert.equal(m.predict({ stopId: '41', lineId: '4', expectedMs: later + 8 * MIN, now: later }).liveSeconds, 0)
    const earlier = now - 45 * MIN
    assert.equal(m.predict({ stopId: '41', lineId: '4', expectedMs: earlier + 8 * MIN, now: earlier }).liveSeconds, 0)
})

test('today: only the drift beyond the usual counts', () => {
    const m = new ArrivalModel()
    // Line 4 is always 2 min late on 8-minute predictions; today too: nothing new.
    teach(m, 40, { line: '4', errorS: 120, horizonMin: 8, start: T0 - 7 * 24 * 60 * MIN })
    const now = T0 + 60 * MIN
    for (const ago of [40, 25, 10]) arrivalToday(m, now - ago * MIN, { errorS: 120, horizons: [8] })
    const p = m.predict({ stopId: '41', lineId: '4', destination: 'Puente Ladrillo', expectedMs: now + 8 * MIN, now })
    assert.ok(Math.abs(p.liveSeconds) <= 5, `live ${p.liveSeconds}`)
    assert.ok(p.correctionSeconds >= 100 && p.correctionSeconds <= 125, `correction ${p.correctionSeconds}`)
})

test('arrivals that never were are forgotten once, at every level, and the rest stays', () => {
    const m = new ArrivalModel()
    // Fourteen good arrivals two minutes late; two "arrivals" of a bus still waiting at the terminus.
    for (let i = 0; i < 16; i++) {
        const ghost = i % 8 === 7
        for (const horizonMin of [1, 7, 15]) {
            m.record({ at: T0 + i * 3 * MIN, lineId: '14', stopId: '199', direction: 'huerta otea', horizonMin, errorS: ghost ? (horizonMin === 1 ? -20 : -480) : 110 + i })
        }
    }
    const ask = (model: ArrivalModel) => model.predict({ stopId: '199', lineId: '14', destination: 'Huerta Otea', expectedMs: T0 + 57 * MIN, now: T0 + 50 * MIN })
    assert.ok(ask(m).earliest, 'two of them are enough for a range of ten minutes')

    const old = JSON.parse(JSON.stringify(m.toJSON()))
    delete old.falseArrivalsRemoved
    const cleaned = ArrivalModel.fromJSON(old)
    for (const [key, [, errors]] of Object.entries(cleaned.toJSON().groups)) {
        assert.equal(errors.length, 14, key)
        assert.ok(errors.every(e => e > 0), key)
    }
    assert.equal(ask(cleaned).earliest, null)

    // Saved since: what is in it was seen with distances, and stays.
    assert.ok(ask(ArrivalModel.fromJSON(JSON.parse(JSON.stringify(m.toJSON())))).earliest)
})
