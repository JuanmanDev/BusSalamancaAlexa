import { dayTypeOf, madridTime } from './serviceCalendar.ts'
import { AT_STOP_M, cannotHaveArrived, DEFAULT_PACE, type Pace, STILL_TOLERANCE_M, usableDistance } from './arrivalTrust.ts'

/**
 * Corrects SIRI's arrival times with what this app has seen them get wrong.
 *
 * SIRI's expected time is the starting point and is often optimistic or stale. Every time the
 * server reads a stop it remembers what SIRI predicted for each bus, and when that bus reaches
 * the stop (it is reported a few metres away, or it drops off the stop's list right when it was
 * due) the real arrival time is known. The difference, real minus predicted, is the error of
 * each earlier prediction. Errors are kept per line, stop, direction, kind of day (working day,
 * Saturday, Sunday/holiday), time band and how far ahead the prediction was made.
 *
 * A prediction asks the most specific group with enough history and shrinks its median error
 * towards the broader group's (a handful of samples at one stop does not outvote a thousand on
 * the line). The spread of past errors decides how sure to sound: a narrow spread gives a
 * minute, a wide one "approx." or a range. With no history it is SIRI's time, unchanged.
 *
 * Nothing here is invented: no traffic, no events, no assumed delays. Context signals have
 * their own interface in contextSignals.ts; the one source wired in (the city's street
 * closures) only marks an arrival as approximate, it never moves the minute.
 *
 * Every client gets its minutes from `predict`, through presentArrivals(): the web page, the
 * HTTP API, the Alexa skill and the MCP server say the same arrival.
 */

export interface ObservedArrival {
    lineId: string
    destination?: string | null
    /** SIRI's expected arrival (ISO). */
    expectedArrivalTime: string
    vehicleRef?: string | null
    /** Metres from the bus to the stop, when the feed says. */
    distance?: number | null
}

export interface ArrivalPrediction {
    /** What to say: the corrected arrival time (ISO). */
    arrivalTime: string
    /** A range worth showing instead of one minute (ISO), or null. */
    earliest: string | null
    latest: string | null
    /** Say "approx.": the history shows this kind of prediction is not good to the minute. */
    approximate: boolean
    /** siri: no history to correct with; history: corrected; estimate: the bus dropped out of the feed;
     *  position: worked out from how far the bus is (set by presentArrivals, see arrivalTrust.ts). */
    basis: 'siri' | 'history' | 'estimate' | 'position' | 'timetable'
    /** Past arrivals behind the correction (most specific group used). */
    samples: number
    /** Seconds added to SIRI's time. */
    correctionSeconds: number
    /** Part of the correction that comes from how the line is running today (last hour). */
    liveSeconds: number
}

export interface ErrorSample {
    /** When the bus actually arrived (ms). */
    at: number
    lineId: string
    stopId: string
    direction: string
    /** Minutes between the prediction and the time it predicted. */
    horizonMin: number
    /** Real arrival minus predicted arrival, seconds (positive: the bus came later). */
    errorS: number
}

export interface ModelConfig {
    /** A group with fewer samples says nothing. */
    minSamples: number
    /** Quantiles (the range) need at least this many. */
    rangeSamples: number
    /** Weight of the broader group's correction when shrinking a specific one. */
    shrink: number
    /** Samples kept per group (newest). */
    cap: number
    retentionMs: number
    /** Corrections are capped: beyond this, something else is wrong. */
    maxCorrectionS: number
    /** Spread (p90 − p10) from which the answer says "approx.", and from which it gives a range. */
    approxSpreadS: number
    rangeSpreadS: number
    /** Without history, predictions this far ahead are said as "approx.". */
    approxWithoutHistoryMin: number
}

export const DEFAULT_CONFIG: ModelConfig = {
    minSamples: 5,
    rangeSamples: 12,
    shrink: 8,
    cap: 160,
    retentionMs: 28 * 24 * 3600 * 1000,
    maxCorrectionS: 600,
    approxSpreadS: 120,
    rangeSpreadS: 240,
    approxWithoutHistoryMin: 10,
}

// --- Arrival detection -------------------------------------------------------------------

/**
 * A bus at the stop and announced for later than this has not come: it waits there for its time
 * (seen on 29 Dec 2026: 0 m away and due in 348 s), or it is another turn's.
 */
const AT_STOP_DUE_MS = 60_000
/** Speed used to date an arrival from how far past the stop the bus already is (m/s). */
const PASSING_SPEED_MS = 5
/** A bus that drops off the stop's list counts as arrived only if it was due this soon... */
const VANISH_DUE_WITHIN_MS = 150_000
/** ...and the stop was looked at again within this gap (else when it arrived is unknown). */
const VANISH_MAX_GAP_MS = 90_000
/** ...and it was this close, when the feed gives distances. */
const VANISH_MAX_DISTANCE_M = 400
/** Tracks nobody looked at for this long are forgotten. */
const TRACK_TTL_MS = 15 * 60_000
/** After arriving, a bus is not tracked again at the same stop for a while (it may linger listed). */
const REARM_MS = 15 * 60_000
/** Predictions further ahead than this are not learned from. */
const MAX_HORIZON_MIN = 45

// --- Today's conditions ------------------------------------------------------------------
//
// The history says how a line usually runs at this hour; today can differ (an accident, a
// diversion, a match). Arrivals measured in the last hour on the same line show by how much: each
// one's error beyond what the history already predicted, per minute of prediction horizon (a bus
// running late is later the further ahead it was predicted). This is this app's own measurement,
// not an outside traffic feed.

/** How far back today's conditions look. */
const LIVE_WINDOW_MS = 60 * 60_000
/** Distinct arrivals needed on the line before today's conditions count. */
const LIVE_MIN_ARRIVALS = 3
/** Weight of "no change" against them: n / (n + LIVE_SHRINK). */
const LIVE_SHRINK = 3
/** Seconds of drift per minute of horizon beyond which a reading is not believed. */
const LIVE_MAX_RATE = 30
const LIVE_MAX_ADJUSTMENT_S = 300

// --- Pace --------------------------------------------------------------------------------
//
// How long buses really take per metre on the last stretch before a stop, measured on arrivals
// seen at the stop. Used only when the announced time is impossible (see arrivalTrust.ts).

const PACE_MIN_M = 150
const PACE_MAX_M = 1500
const PACE_CAP = 200
/** Longer than a stop or a red light: a wait. */
const PACE_HALT_MS = 75_000
const PUT_BACK_MS = 4 * 60_000
const PACE_MIN_SAMPLES = 12
const ALL_LINES = '*'

/** Brought forward by this much and then "on time": see removeFalseArrivals(). */
const FALSE_ARRIVAL_EARLY_S = 240

/** Horizon buckets, upper bounds in minutes. */
const HORIZONS = [2, 5, 10, 20, Infinity]
export function horizonBucket(minutes: number): number {
    return HORIZONS.findIndex(limit => minutes < limit)
}

/** Time bands of the day (Salamanca time), start hours. */
const BANDS = [0, 6, 9, 12, 15, 18, 21]
export function timeBand(hour: number): number {
    let band = 0
    for (let i = 0; i < BANDS.length; i++) if (hour >= BANDS[i]!) band = i
    return band
}

export function normaliseDirection(destination: string | null | undefined): string {
    return (destination ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || '-'
}

interface Track {
    stopId: string
    lineId: string
    vehicleRef: string
    direction: string
    /** One prediction per horizon bucket: when it was made and what it said. */
    predictions: Map<number, { madeAt: number, predicted: number }>
    /**
     * What its pace is measured from: the first look at the bus within PACE_MAX_M, or the last one
     * where it stood for long (waiting at the end of the line is not pace).
     */
    approach: { at: number, distance: number } | null
    /** Where it last moved to, and when. */
    halt: { at: number, distance: number } | null
    lastSeenAt: number
    lastPredicted: number
    lastDistance: number | null
}

export interface Detection {
    stopId: string
    lineId: string
    vehicleRef: string
    arrivedAt: number
    how: 'at-stop' | 'vanished'
    samples: ErrorSample[]
}

// --- Statistics --------------------------------------------------------------------------

interface Reservoir { t: number[], e: number[] }

function quantile(sorted: number[], q: number): number {
    const pos = (sorted.length - 1) * q
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

export interface PredictQuery {
    stopId: string
    lineId: string
    destination?: string | null
    /** SIRI's expected arrival, ms. */
    expectedMs: number
    now: number
    /** The bus is missing from the latest SIRI answer and kept from an earlier one. */
    isEstimate?: boolean
}

export class ArrivalModel {
    private readonly groups = new Map<string, Reservoir>()
    private readonly tracks = new Map<string, Track>()
    private readonly rearm = new Map<string, number>()
    /** Seconds per metre, newest last, per line and for all of them. */
    private readonly paces = new Map<string, number[]>()
    /** Prequential evaluation: each arrival is predicted before the model learns from it. */
    private readonly evaluation = { n: 0, siriAbsS: 0, modelAbsS: 0, inRange: 0, ranged: 0, since: 0 }
    /** Today's conditions: per sample, the drift beyond the history, in seconds per minute of horizon. */
    private live: { at: number, lineId: string, rate: number }[] = []

    readonly config: ModelConfig

    constructor(config: ModelConfig = DEFAULT_CONFIG) {
        this.config = config
    }

    // ----- Learning

    /**
     * One answer from SIRI for a stop. Returns the arrivals it reveals (and learns from them).
     * `arrivals` must be SIRI's own list, not one padded with buses kept from earlier answers.
     */
    observe(stopId: string, arrivals: ObservedArrival[], observedAt: number): Detection[] {
        const detections: Detection[] = []
        const present = new Set<string>()

        for (const a of arrivals) {
            if (!a.vehicleRef || !a.lineId) continue
            const predicted = Date.parse(a.expectedArrivalTime)
            if (!Number.isFinite(predicted)) continue
            const key = `${stopId}|${a.lineId}|${a.vehicleRef}`
            present.add(key)
            const rearmAt = this.rearm.get(key)
            if (rearmAt !== undefined && observedAt < rearmAt) continue

            let track = this.tracks.get(key)
            const atStop = typeof a.distance === 'number' && Number.isFinite(a.distance) && a.distance <= AT_STOP_M
                && (a.distance < 0 || predicted - observedAt <= AT_STOP_DUE_MS)
            if (!track && atStop) {
                // First seen already at the stop: no prediction was ever tested, nothing to learn.
                this.rearm.set(key, observedAt + REARM_MS)
                continue
            }
            if (!track) {
                track = {
                    stopId, lineId: a.lineId, vehicleRef: a.vehicleRef, direction: normaliseDirection(a.destination),
                    predictions: new Map(), approach: null, halt: null, lastSeenAt: observedAt, lastPredicted: predicted, lastDistance: null,
                }
                this.tracks.set(key, track)
            }
            // Parked, and its time put back by minutes: the feed has remembered that the bus waits
            // there. What it said meanwhile is not how the line usually runs.
            if (track.halt && observedAt - track.halt.at >= PACE_HALT_MS && predicted - track.lastPredicted >= PUT_BACK_MS) {
                track.predictions.clear()
            }
            const horizonMin = (predicted - observedAt) / 60_000
            if (horizonMin >= 0 && horizonMin <= MAX_HORIZON_MIN) {
                const bucket = horizonBucket(horizonMin)
                if (!track.predictions.has(bucket)) track.predictions.set(bucket, { madeAt: observedAt, predicted })
            }
            const previousLook = track.lastSeenAt
            track.lastSeenAt = observedAt
            track.lastPredicted = predicted
            track.lastDistance = usableDistance(a.distance)
            if (!track.approach && track.lastDistance !== null && track.lastDistance >= PACE_MIN_M && track.lastDistance <= PACE_MAX_M) {
                track.approach = { at: observedAt, distance: track.lastDistance }
            }
            if (track.lastDistance === null || !track.halt || Math.abs(track.lastDistance - track.halt.distance) >= STILL_TOLERANCE_M) {
                track.halt = track.lastDistance === null ? null : { at: observedAt, distance: track.lastDistance }
            } else if (track.approach && observedAt - track.halt.at >= PACE_HALT_MS) {
                track.approach = track.lastDistance >= PACE_MIN_M ? { at: observedAt, distance: track.lastDistance } : null
            }

            if (atStop) {
                // Past the stop already: it got there a little earlier, but not before the last look.
                const passedM = Math.min(300, Math.max(0, -(a.distance as number)))
                const arrivedAt = Math.max(previousLook, observedAt - (passedM / PASSING_SPEED_MS) * 1000)
                // Dated to the gap between two looks: only a short one says how fast it came.
                if (track.approach && observedAt - previousLook <= VANISH_MAX_GAP_MS) {
                    this.recordPace(track.lineId, (arrivedAt - track.approach.at) / 1000 / track.approach.distance)
                }
                detections.push(this.close(key, track, arrivedAt, 'at-stop'))
            }
        }

        for (const [key, track] of this.tracks) {
            if (track.stopId !== stopId || present.has(key)) continue
            const gap = observedAt - track.lastSeenAt
            const wasDue = track.lastPredicted - track.lastSeenAt <= VANISH_DUE_WITHIN_MS
            const wasClose = track.lastDistance === null || track.lastDistance <= VANISH_MAX_DISTANCE_M
            if (track.lastDistance !== null && cannotHaveArrived(track.lastDistance, track.lastSeenAt, observedAt)) {
                // Dropped while still on its way: not an arrival. What the feed said before is a
                // ghost's time (see arrivalTrust.ts); learning from it would spoil the good ones.
                this.tracks.delete(key)
            } else if (gap <= VANISH_MAX_GAP_MS && wasDue && wasClose) {
                // It arrived somewhere between the two looks: at the predicted time if that falls
                // in between, else halfway (the error of that guess is at most half the gap).
                const arrivedAt = track.lastPredicted >= track.lastSeenAt && track.lastPredicted <= observedAt
                    ? track.lastPredicted
                    : (track.lastSeenAt + observedAt) / 2
                detections.push(this.close(key, track, arrivedAt, 'vanished'))
            } else {
                this.tracks.delete(key)
            }
        }

        this.forget(observedAt)
        return detections
    }

    /** When it would help to look at this stop again: shortly after the next tracked bus is due. */
    followUpAt(stopId: string): number | null {
        let at: number | null = null
        for (const track of this.tracks.values()) {
            if (track.stopId !== stopId || track.predictions.size === 0) continue
            const t = Math.max(track.lastPredicted, track.lastSeenAt) + 45_000
            if (at === null || t < at) at = t
        }
        return at
    }

    /** Whether this bus was seen to reach this stop a moment ago. */
    hasArrived(stopId: string, lineId: string, vehicleRef: string, now: number): boolean {
        const until = this.rearm.get(`${stopId}|${lineId}|${vehicleRef}`)
        return until !== undefined && now < until
    }

    recordPace(lineId: string, secondsPerMetre: number): void {
        if (!(secondsPerMetre > 0.05 && secondsPerMetre < 3)) return
        for (const key of [ALL_LINES, lineId]) {
            const list = this.paces.get(key) ?? []
            list.push(Math.round(secondsPerMetre * 1000) / 1000)
            this.paces.set(key, list.slice(-PACE_CAP))
        }
    }

    /** The pace of a line near its stops: its own, else every line's, else a usual one. */
    paceOf(lineId: string): Pace {
        for (const key of [lineId, ALL_LINES]) {
            const list = this.paces.get(key)
            if (!list || list.length < PACE_MIN_SAMPLES) continue
            const sorted = [...list].sort((a, b) => a - b)
            return { fast: quantile(sorted, 0.1), typical: quantile(sorted, 0.5), slow: quantile(sorted, 0.9) }
        }
        return DEFAULT_PACE
    }

    private close(key: string, track: Track, arrivedAt: number, how: Detection['how']): Detection {
        this.tracks.delete(key)
        this.rearm.set(key, arrivedAt + REARM_MS)
        const samples: ErrorSample[] = []
        for (const { madeAt, predicted } of track.predictions.values()) {
            const errorS = (arrivedAt - predicted) / 1000
            if (Math.abs(errorS) > 20 * 60) continue // not the same trip, or a broken feed
            samples.push({
                at: arrivedAt, lineId: track.lineId, stopId: track.stopId, direction: track.direction,
                horizonMin: (predicted - madeAt) / 60_000, errorS,
            })
        }
        this.learn(samples)
        return { stopId: track.stopId, lineId: track.lineId, vehicleRef: track.vehicleRef, arrivedAt, how, samples }
    }

    /**
     * Learns from the samples of one arrival: first scores the prediction the model would have
     * made (honest evaluation), then notes today's drift on the line, then adds them to the history.
     */
    learn(samples: ErrorSample[]): void {
        for (const s of samples) this.evaluate(s)
        for (const s of samples) {
            const predictedMs = s.at - s.errorS * 1000
            const madeAt = predictedMs - s.horizonMin * 60_000
            const usual = this.history(this.keysFor(s.stopId, s.lineId, s.direction, predictedMs, s.horizonMin), madeAt).bias ?? 0
            const rate = (s.errorS - usual) / Math.max(1, s.horizonMin)
            this.live.push({ at: s.at, lineId: s.lineId, rate: Math.max(-LIVE_MAX_RATE, Math.min(LIVE_MAX_RATE, rate)) })
        }
        for (const s of samples) this.record(s)
        const newest = samples.reduce((t, s) => Math.max(t, s.at), 0)
        this.live = this.live.filter(r => r.at > newest - 2 * LIVE_WINDOW_MS).slice(-4000)
    }

    /** Seconds to add for how the line runs today, for a prediction this far ahead. */
    private liveAdjustment(lineId: string, horizonMin: number, now: number): number {
        const byArrival = new Map<number, number[]>()
        for (const r of this.live) {
            if (r.lineId !== lineId || r.at > now || r.at < now - LIVE_WINDOW_MS) continue
            const rates = byArrival.get(r.at)
            if (rates) rates.push(r.rate)
            else byArrival.set(r.at, [r.rate])
        }
        // One bus gives several samples (one per horizon): it counts once.
        const n = byArrival.size
        if (n < LIVE_MIN_ARRIVALS) return 0
        const perArrival = [...byArrival.values()].map(rates => rates.reduce((a, b) => a + b, 0) / rates.length).sort((a, b) => a - b)
        const adjustment = quantile(perArrival, 0.5) * Math.max(1, horizonMin) * (n / (n + LIVE_SHRINK))
        return Math.max(-LIVE_MAX_ADJUSTMENT_S, Math.min(LIVE_MAX_ADJUSTMENT_S, adjustment))
    }

    private forget(now: number) {
        for (const [key, track] of this.tracks) if (now - track.lastSeenAt > TRACK_TTL_MS) this.tracks.delete(key)
        for (const [key, until] of this.rearm) if (now > until) this.rearm.delete(key)
    }

    private keysFor(stopId: string, lineId: string, direction: string, atMs: number, horizonMin: number): string[] {
        const day = dayTypeOf(atMs)
        const band = timeBand(madridTime(atMs).hour)
        const h = horizonBucket(Math.max(0, horizonMin))
        // From the broadest group to the most specific.
        return [
            `h${h}`,
            `h${h}|${day}`,
            `h${h}|${day}|${lineId}`,
            `h${h}|${day}|${lineId}|${direction}|b${band}`,
            `h${h}|${day}|${lineId}|${direction}|b${band}|${stopId}`,
        ]
    }

    record(sample: ErrorSample): void {
        for (const key of this.keysFor(sample.stopId, sample.lineId, sample.direction, sample.at, sample.horizonMin)) {
            let r = this.groups.get(key)
            if (!r) this.groups.set(key, r = { t: [], e: [] })
            r.t.push(sample.at)
            r.e.push(Math.round(sample.errorS))
            if (r.t.length > this.config.cap) {
                r.t.splice(0, r.t.length - this.config.cap)
                r.e.splice(0, r.e.length - this.config.cap)
            }
        }
    }

    private errorsOf(key: string, now: number): number[] {
        const r = this.groups.get(key)
        if (!r) return []
        const cutoff = now - this.config.retentionMs
        let drop = 0
        while (drop < r.t.length && r.t[drop]! < cutoff) drop++
        if (drop) { r.t.splice(0, drop); r.e.splice(0, drop) }
        return r.e
    }

    // ----- Predicting

    /**
     * What the history says for these groups (broadest first): each level's median, shrunk toward
     * the broader level's when it has few samples, and the spread of the most specific level that
     * has enough samples for one.
     */
    private history(keys: string[], now: number) {
        const c = this.config
        let bias: number | null = null
        let samples = 0
        let spread: { lo: number, hi: number } | null = null
        for (const key of keys) {
            const errors = this.errorsOf(key, now)
            if (errors.length < c.minSamples) continue
            const sorted = [...errors].sort((a, b) => a - b)
            const median = quantile(sorted, 0.5)
            bias = bias === null ? median : (errors.length * median + c.shrink * bias) / (errors.length + c.shrink)
            samples = errors.length
            if (errors.length >= c.rangeSamples) spread = { lo: quantile(sorted, 0.1), hi: quantile(sorted, 0.9) }
        }
        return { bias, samples, spread }
    }

    predict(q: PredictQuery): ArrivalPrediction {
        const c = this.config
        const horizonMin = (q.expectedMs - q.now) / 60_000
        const keys = this.keysFor(q.stopId, q.lineId, normaliseDirection(q.destination), q.expectedMs, horizonMin)
        const { bias, samples, spread } = this.history(keys, q.now)

        const due = horizonMin <= 0.5
        const live = due ? 0 : this.liveAdjustment(q.lineId, horizonMin, q.now)
        const learned = bias !== null || live !== 0
        const correction = !learned || due ? 0 : Math.max(-c.maxCorrectionS, Math.min(c.maxCorrectionS, (bias ?? 0) + live))
        const arrival = Math.max(q.now, q.expectedMs + correction * 1000)

        let approximate: boolean
        let earliest: number | null = null
        let latest: number | null = null
        if (spread && !due) {
            const width = spread.hi - spread.lo
            approximate = width >= c.approxSpreadS
            if (width >= c.rangeSpreadS) {
                earliest = Math.max(q.now, Math.min(arrival, q.expectedMs + spread.lo * 1000))
                latest = Math.max(arrival, q.expectedMs + spread.hi * 1000)
            }
        } else {
            approximate = !due && horizonMin >= c.approxWithoutHistoryMin
        }
        if (q.isEstimate) approximate = true

        return {
            arrivalTime: new Date(arrival).toISOString(),
            earliest: earliest === null ? null : new Date(earliest).toISOString(),
            latest: latest === null ? null : new Date(latest).toISOString(),
            approximate,
            basis: q.isEstimate ? 'estimate' : learned ? 'history' : 'siri',
            samples,
            correctionSeconds: Math.round(correction),
            liveSeconds: Math.round(live),
        }
    }

    // ----- Honesty about how well it does

    private evaluate(s: ErrorSample) {
        const predictedMs = s.at - s.errorS * 1000
        const madeAt = predictedMs - s.horizonMin * 60_000
        const p = this.predict({ stopId: s.stopId, lineId: s.lineId, destination: s.direction, expectedMs: predictedMs, now: madeAt })
        const ev = this.evaluation
        if (!ev.since) ev.since = s.at
        ev.n++
        ev.siriAbsS += Math.abs(s.errorS)
        ev.modelAbsS += Math.abs(s.at - Date.parse(p.arrivalTime)) / 1000
        if (p.earliest && p.latest) {
            ev.ranged++
            if (s.at >= Date.parse(p.earliest) - 30_000 && s.at <= Date.parse(p.latest) + 30_000) ev.inRange++
        }
    }

    stats() {
        const ev = this.evaluation
        let samples = 0
        for (const [key, r] of this.groups) if (!key.includes('|')) samples += r.e.length
        const now = this.live.reduce((t, r) => Math.max(t, r.at), 0)
        const lines = [...new Set(this.live.map(r => r.lineId))]
        const today = lines
            .map(lineId => ({ lineId, secondsAt10Min: Math.round(this.liveAdjustment(lineId, 10, now)) }))
            .filter(l => l.secondsAt10Min !== 0)
        return {
            trackedBuses: this.tracks.size,
            /** Lines running differently today: the extra seconds on a prediction 10 min ahead. */
            today,
            groups: this.groups.size,
            samplesByHorizon: HORIZONS.map((limit, i) => ({ upToMin: Number.isFinite(limit) ? limit : null, samples: this.groups.get(`h${i}`)?.e.length ?? 0 })),
            samples,
            evaluation: ev.n ? {
                arrivalsSince: new Date(ev.since).toISOString(),
                predictions: ev.n,
                siriMeanAbsErrorS: Math.round(ev.siriAbsS / ev.n),
                modelMeanAbsErrorS: Math.round(ev.modelAbsS / ev.n),
                rangeCoverage: ev.ranged ? Math.round((ev.inRange / ev.ranged) * 100) / 100 : null,
            } : null,
        }
    }

    // ----- Persistence (plain JSON, bounded by `cap` per group)

    toJSON() {
        const groups: Record<string, [number[], number[]]> = {}
        for (const [key, r] of this.groups) groups[key] = [r.t.map(t => Math.round(t / 1000)), r.e]
        return { version: 1, falseArrivalsRemoved: true, savedAt: new Date().toISOString(), evaluation: this.evaluation, groups, paces: Object.fromEntries(this.paces) }
    }

    /**
     * Until 29 Dec 2026 the SOAP source came without distances, and a bus waiting at the end of the
     * line whose announced time was brought forward and ran out counted as arrived: minutes early
     * for what had been said of it before, on time for the last thing said. A couple of those among
     * a stop's good arrivals turn "9 min" into "1-11 min". Files saved since are not touched: with
     * the distance known, a bus that really comes that early is worth learning from.
     */
    private removeFalseArrivals(): number {
        const arrivals = new Map<string, { h: number, at: number, e: number }[]>()
        for (const [key, r] of this.groups) {
            const [h, ...rest] = key.split('|')
            if (rest.length !== 5) continue // only the groups of one stop tell arrivals apart
            r.t.forEach((at, i) => {
                const id = `${rest.join('|')}|${at}`
                const list = arrivals.get(id) ?? []
                list.push({ h: Number(h!.slice(1)), at, e: r.e[i]! })
                arrivals.set(id, list)
            })
        }
        const drop = new Set<string>()
        let removed = 0
        for (const samples of arrivals.values()) {
            const nearest = samples.reduce((a, b) => (b.h < a.h ? b : a))
            const earliest = Math.min(...samples.map(s => s.e))
            if (earliest > -FALSE_ARRIVAL_EARLY_S || nearest.e - earliest < FALSE_ARRIVAL_EARLY_S) continue
            removed++
            for (const s of samples) drop.add(`h${s.h}|${s.at}|${s.e}`)
        }
        if (!drop.size) return 0
        for (const [key, r] of this.groups) {
            const h = key.split('|')[0]
            const keep = r.t.map((at, i) => !drop.has(`${h}|${at}|${r.e[i]}`))
            if (keep.every(Boolean)) continue
            r.t = r.t.filter((_, i) => keep[i])
            r.e = r.e.filter((_, i) => keep[i])
        }
        console.log(`[ArrivalModel] Forgot ${removed} arrivals that never were`)
        return removed
    }

    static fromJSON(data: any, config: ModelConfig = DEFAULT_CONFIG): ArrivalModel {
        const model = new ArrivalModel(config)
        if (data?.version !== 1 || typeof data.groups !== 'object') return model
        for (const [key, value] of Object.entries<any>(data.groups)) {
            const [t, e] = value as [number[], number[]]
            if (!Array.isArray(t) || !Array.isArray(e) || t.length !== e.length) continue
            model.groups.set(key, { t: t.map(s => s * 1000), e: [...e] })
        }
        if (!data.falseArrivalsRemoved) model.removeFalseArrivals()
        for (const [key, list] of Object.entries<any>(data.paces ?? {})) {
            if (Array.isArray(list)) model.paces.set(key, list.filter(p => typeof p === 'number' && Number.isFinite(p)).slice(-PACE_CAP))
        }
        if (data.evaluation && typeof data.evaluation.n === 'number') Object.assign(model.evaluation, data.evaluation)
        return model
    }
}
