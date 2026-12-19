/**
 * Composable for SIRI bus service integration
 * Uses Nuxt API endpoints that proxy requests to the SIRI service (avoiding CORS)
 */

import type { BusLine, BusStop, BusArrival, BusVehicle } from '~/types/bus'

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

    async function fetchArrivals(stopId: string): Promise<BusArrival[]> {
        const data = await $fetch<any[]>(`/api/bus/stop/${stopId}/arrivals`)
        if (!data) return []

        // Convert ISO strings back to Date objects
        return data.map(item => ({
            ...item,
            expectedArrivalTime: new Date(item.expectedArrivalTime),
            aimedArrivalTime: item.aimedArrivalTime ? new Date(item.aimedArrivalTime) : undefined,
        }))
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
        fetchArrivals,
        fetchVehicles,
    }
}

const CATALOGUE_TTL_MS = 10 * 60 * 1000
const catalogue = new Map<string, { at: number, value: Promise<any[]> }>()

function cachedCatalogue<T>(key: string, load: () => Promise<T[] | null | undefined>): Promise<T[]> {
    if (import.meta.server) return load().then(d => d || [])
    const hit = catalogue.get(key)
    if (hit && Date.now() - hit.at < CATALOGUE_TTL_MS) return hit.value as Promise<T[]>
    const value = load().then(d => d || [])
    catalogue.set(key, { at: Date.now(), value })
    // A failed load is not kept: the next caller tries again.
    value.catch(() => { if (catalogue.get(key)?.value === value) catalogue.delete(key) })
    return value
}
