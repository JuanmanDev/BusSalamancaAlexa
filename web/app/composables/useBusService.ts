/**
 * Composable for SIRI bus service integration
 * Uses Nuxt API endpoints that proxy requests to the SIRI service (avoiding CORS)
 */

import type { BusLine, BusStop, BusVehicle } from '~/types/bus'
import type { ArrivalDTO } from '~/utils/liveArrivals'

export function useBusService() {
    const isLoading = ref(false)
    const error = ref<string | null>(null)

    // The stop and line catalogue changes a few times a year; every page context used to fetch
    // and parse it again on each navigation. On the client it is kept for a while and shared.
    async function fetchLines(): Promise<BusLine[]> {
        return cachedCatalogue('lines', () => $fetch<BusLine[]>('/api/bus/lines'))
    }

    async function fetchStops(): Promise<BusStop[]> {
        return cachedCatalogue('stops', () => $fetch<BusStop[]>('/api/bus/stops'))
    }

    /** When the next bus of each line is due (ms) at up to 12 stops: stop → line → time. */
    async function fetchArrivalTimes(stopIds: string[]): Promise<Map<string, Map<string, number>>> {
        const times = new Map<string, Map<string, number>>()
        if (!stopIds.length) return times
        const answer = await $fetch<{ stops: Record<string, { arrivals?: ArrivalDTO[] }> }>('/api/bus/arrivals', {
            query: { stops: stopIds.join(',') },
            timeout: 8000,
        })
        for (const [stopId, { arrivals }] of Object.entries(answer.stops)) {
            if (!arrivals) continue
            const byLine = new Map<string, number>()
            for (const arrival of arrivals) {
                const live = parseLiveArrival(arrival)
                if (live && live.at < (byLine.get(live.lineId) ?? Infinity)) byLine.set(live.lineId, live.at)
            }
            times.set(stopId, byLine)
        }
        return times
    }

    async function fetchVehicles(): Promise<BusVehicle[]> {
        const data = await $fetch<BusVehicle[]>('/api/bus/vehicles')
        return data || []
    }

    return {
        isLoading,
        error,
        fetchLines,
        fetchStops,
        fetchArrivalTimes,
        fetchVehicles,
    }
}

const CATALOGUE_TTL_MS = 10 * 60 * 1000
const catalogue = new Map<string, { at: number, value: Promise<any[]> }>()

/** Keeps a catalogue that came with the page, unless there is one already. */
export function seedCatalogue(key: 'stops' | 'lines', value: any[]) {
    if (import.meta.client && !catalogue.has(key)) catalogue.set(key, { at: Date.now(), value: Promise.resolve(value) })
}

function cachedCatalogue<T>(key: string, load: () => Promise<T[] | null | undefined>): Promise<T[]> {
    if (import.meta.server) return load().then(d => d || [])
    const hit = catalogue.get(key)
    if (hit && Date.now() - hit.at < CATALOGUE_TTL_MS) return hit.value as Promise<T[]>
    const value = load().then((d) => {
        // An empty answer is a failure of the source, not a city without buses: ask again next time.
        if (!d?.length) catalogue.delete(key)
        return d || []
    })
    catalogue.set(key, { at: Date.now(), value })
    // A failed load is not kept: the next caller tries again.
    value.catch(() => { if (catalogue.get(key)?.value === value) catalogue.delete(key) })
    return value
}
