import { defineStore } from 'pinia'
import type { ArrivalDTO, ArrivalView, ArrivalsFreshness, LiveArrival } from '~/utils/liveArrivals'

/**
 * Live arrivals for every stop on screen, from one poller.
 *
 * Components subscribe to the stops they show (the stop page to one, the home screen to its
 * favourites and nearby stops); the store fetches all of them in one request, every POLL_MS,
 * only while the page is visible. When the page comes back it aborts whatever was in flight
 * (requests started before a freeze tend to hang) and asks again at once; until the answer
 * lands, the age of what is on screen is plain to see, and too-old data is not shown at all.
 *
 * Answers can arrive out of order — a slow one for the previous poll after a fast one for the
 * next — so each request carries a sequence number and a stop only takes answers newer than
 * the one it shows.
 */

export type ArrivalsErrorCode = 'service_unavailable' | 'load_failed' | 'offline'

interface StopEntry {
    arrivals: LiveArrival[]
    /** Server-clock ms of the SIRI read behind `arrivals`. */
    observedAt: number | null
    error: ArrivalsErrorCode | null
    inFlight: number
    appliedSeq: number
}

export interface StopArrivalsView {
    /** Nothing to show yet and a request is on its way. */
    loading: boolean
    /** A request is on its way while something is already shown. */
    refreshing: boolean
    arrivals: ArrivalView[]
    freshness: ArrivalsFreshness | null
    ageMs: number | null
    /** Data existed but was too old to show. */
    discarded: boolean
    error: ArrivalsErrorCode | null
}

interface BatchAnswer {
    serverTime: string
    stops: Record<string, { observedAt: string, arrivals: ArrivalDTO[] } | { error: ArrivalsErrorCode }>
}

const POLL_MS = 12_000
const MAX_BATCH = 12

function classifyError(e: unknown): ArrivalsErrorCode {
    if (import.meta.client && navigator.onLine === false) return 'offline'
    const status = (e as { statusCode?: number })?.statusCode ?? (e as { response?: { status?: number } })?.response?.status
    return status === 503 ? 'service_unavailable' : 'load_failed'
}

export const useArrivalsStore = defineStore('arrivals', () => {
    const entries = reactive<Record<string, StopEntry>>({})
    /** serverTime − clientTime, so countdowns follow the server's clock, not a wrong phone clock. */
    const clockOffset = ref(0)

    const subscribers = new Map<string, number>()
    const controllers = new Set<AbortController>()
    let seq = 0
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let queued = new Set<string>()
    let queueScheduled = false
    let lifecycleBound = false

    function entry(stopId: string): StopEntry {
        return entries[stopId] ??= { arrivals: [], observedAt: null, error: null, inFlight: 0, appliedSeq: 0 }
    }

    function serverNow(clientNow = Date.now()) {
        return clientNow + clockOffset.value
    }

    function apply(e: StopEntry, result: BatchAnswer['stops'][string]) {
        if ('error' in result) {
            e.error = result.error
            return
        }
        e.arrivals = result.arrivals
            .map(parseLiveArrival)
            .filter((a): a is LiveArrival => a !== null)
        e.observedAt = Date.parse(result.observedAt)
        e.error = null
    }

    /**
     * On the server: send the page with its arrivals already in it, if they are quick to get. If
     * not, the page goes without them, and the answer, which the server keeps for a few seconds,
     * is ready when the browser asks.
     */
    async function preload(stopId: string, patience = 450) {
        try {
            const answer = await $fetch<BatchAnswer>('/api/bus/arrivals', { query: { stops: stopId }, retry: 0, timeout: patience })
            const result = answer.stops[stopId]
            if (result && !('error' in result)) apply(entry(stopId), result)
        } catch { /* the browser will ask, and say so if it fails */ }
    }

    /** Someone is on their way to this stop: ask now, not once its page is there. */
    function prefetch(stopId: string) {
        const e = entry(stopId)
        if (!e.inFlight && (e.observedAt === null || serverNow() - e.observedAt > POLL_MS / 2)) queueFetch(stopId)
    }

    async function fetchBatch(stopIds: string[]) {
        if (!stopIds.length) return
        const mySeq = ++seq
        const controller = new AbortController()
        controllers.add(controller)
        for (const id of stopIds) entry(id).inFlight++
        const sentAt = Date.now()
        try {
            const answer = await $fetch<BatchAnswer>('/api/bus/arrivals', {
                query: { stops: stopIds.join(',') },
                signal: controller.signal,
                retry: 0,
                timeout: 10_000,
            })
            const receivedAt = Date.now()
            const serverTime = Date.parse(answer.serverTime)
            if (!Number.isNaN(serverTime)) {
                const offset = serverTime - (sentAt + receivedAt) / 2
                // Jitter of a second or two is network noise, not a wrong clock.
                if (Math.abs(offset - clockOffset.value) > 2000) clockOffset.value = offset
            }
            for (const id of stopIds) {
                const e = entry(id)
                if (mySeq < e.appliedSeq) continue
                const result = answer.stops[id]
                if (!result) continue
                e.appliedSeq = mySeq
                apply(e, result)
            }
        } catch (error) {
            if (controller.signal.aborted) return
            const code = classifyError(error)
            for (const id of stopIds) {
                const e = entry(id)
                if (mySeq < e.appliedSeq) continue
                e.appliedSeq = mySeq
                e.error = code
            }
        } finally {
            controllers.delete(controller)
            for (const id of stopIds) entry(id).inFlight = Math.max(0, entry(id).inFlight - 1)
        }
    }

    async function refresh(stopIds: string[] = [...subscribers.keys()]) {
        const ids = [...new Set(stopIds)]
        const batches: string[][] = []
        for (let i = 0; i < ids.length; i += MAX_BATCH) batches.push(ids.slice(i, i + MAX_BATCH))
        await Promise.all(batches.map(fetchBatch))
    }

    function schedulePoll() {
        if (pollTimer) clearTimeout(pollTimer)
        pollTimer = null
        if (!import.meta.client || !subscribers.size) return
        pollTimer = setTimeout(async () => {
            pollTimer = null
            // Hidden pages do not poll; the resume handler refreshes when they come back.
            if (document.visibilityState === 'hidden') return
            await refresh()
            schedulePoll()
        }, POLL_MS)
    }

    // Stops subscribed in the same tick (a home screen mounting ten cards) share one request.
    function queueFetch(stopId: string) {
        queued.add(stopId)
        if (queueScheduled) return
        queueScheduled = true
        queueMicrotask(() => {
            queueScheduled = false
            const ids = [...queued]
            queued = new Set()
            refresh(ids)
        })
    }

    function bindLifecycle() {
        if (lifecycleBound || !import.meta.client) return
        lifecycleBound = true
        const lifecycle = useAppLifecycle()
        lifecycle.onResume((info) => {
            if (!subscribers.size) return
            const reallyAway = info.awayMs > 3000 || info.reasons.some(r => r !== 'focus')
            const now = serverNow()
            const ids = [...subscribers.keys()].filter(id => {
                const observedAt = entries[id]?.observedAt ?? null
                return reallyAway || observedAt === null || now - observedAt > POLL_MS
            })
            if (!ids.length) return
            if (reallyAway) {
                for (const controller of controllers) controller.abort()
                controllers.clear()
            }
            refresh(ids).then(schedulePoll)
        })
        watch(lifecycle.visible, (isVisible) => {
            if (!isVisible && pollTimer) {
                clearTimeout(pollTimer)
                pollTimer = null
            }
        })
    }

    /** Start watching a stop. Returns the function that stops watching it. */
    function subscribe(stopId: string): () => void {
        if (!import.meta.client) return () => {}
        bindLifecycle()
        subscribers.set(stopId, (subscribers.get(stopId) ?? 0) + 1)
        prefetch(stopId)
        if (!pollTimer) schedulePoll()

        let active = true
        return () => {
            if (!active) return
            active = false
            const count = (subscribers.get(stopId) ?? 1) - 1
            if (count > 0) subscribers.set(stopId, count)
            else subscribers.delete(stopId)
            if (!subscribers.size && pollTimer) {
                clearTimeout(pollTimer)
                pollTimer = null
            }
        }
    }

    /** What a stop's arrivals look like at `clientNow`. Pure: call it from a computed. */
    function view(stopId: string | null | undefined, clientNow: number): StopArrivalsView {
        const e = stopId ? entries[stopId] : undefined
        if (!e) {
            return { loading: true, refreshing: false, arrivals: [], freshness: null, ageMs: null, discarded: false, error: null }
        }
        const now = serverNow(clientNow)
        const ageMs = e.observedAt !== null ? Math.max(0, now - e.observedAt) : null
        const freshness = ageMs !== null ? arrivalsFreshness(ageMs) : null
        const usable = freshness === 'live' || freshness === 'aging'
        return {
            // Nothing worth showing yet, and an answer is on its way.
            loading: !usable && !e.error && (e.inFlight > 0 || e.observedAt === null),
            refreshing: usable && e.inFlight > 0,
            arrivals: usable ? viewArrivals(e.arrivals, now) : [],
            freshness,
            ageMs,
            discarded: freshness === 'stale',
            error: e.error,
        }
    }

    /** Vehicles due at a stop, for the map to highlight them. */
    function vehicleRefsAt(stopId: string): string[] {
        return (entries[stopId]?.arrivals ?? []).map(a => a.vehicleRef).filter((v): v is string => !!v)
    }

    return { entries, clockOffset, preload, prefetch, subscribe, refresh, view, vehicleRefsAt, serverNow }
})
