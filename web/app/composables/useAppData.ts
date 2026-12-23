import type { AsyncDataOptions } from '#app'
import type { BusStop, BusLine } from '~/types/bus'

export const useBusStops = (options?: AsyncDataOptions<BusStop[]>) => {
    const busService = useBusService()
    const asyncData = useAsyncData<BusStop[]>('all-stops', () => busService.fetchStops(), {
        server: true,
        default: () => ([] as BusStop[]),
        ...options
    } as any)

    if (import.meta.client) {
        keepCatalogue('stops', 'all-stops', asyncData.data)
    }

    return asyncData
}

export const useBusLines = (options?: AsyncDataOptions<BusLine[]>) => {
    const busService = useBusService()
    const asyncData = useAsyncData<BusLine[]>('all-lines-v3', () => busService.fetchLines(), {
        server: true,
        default: () => ([] as BusLine[]),
        ...options
    } as any)

    if (import.meta.client) {
        keepCatalogue('lines', 'all-lines-v3', asyncData.data)
    }

    return asyncData
}

/**
 * The page arrives with the catalogue in it: share it with the map and the planner instead of
 * downloading it again, and only ask when it came empty.
 */
function keepCatalogue(name: 'stops' | 'lines', key: string, data: Ref<unknown>) {
    if (Array.isArray(data.value) && data.value.length) seedCatalogue(name, data.value)
    else onNuxtReady(() => { if (!(data.value as unknown[] | null)?.length) void refreshNuxtData(key) })
}
