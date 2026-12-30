import type { MaybeRefOrGetter } from 'vue'

/** As the map does (BaseMap): older than this, a bus is not where it says. */
const STALE_MS = 30_000
const MAX_AGE_MS = 2 * 60_000

/**
 * The buses of a line on the street now, and what is known: 'looking' until the first answer, and
 * 'silent' when there are no positions of any line, by night or because the source fails (it looks
 * the same from here): then nobody can say that this line has no buses.
 */
export function useLineBuses(lineId: MaybeRefOrGetter<string>) {
    const mapStore = useMapStore()
    const { now } = useAppLifecycle()
    const state = computed(() => {
        if (mapStore.vehiclesReceivedAt !== null && now.value - mapStore.vehiclesReceivedAt < STALE_MS) return 'known'
        return mapStore.vehiclesAsked ? 'silent' : 'looking'
    })
    const buses = computed(() => state.value === 'known'
        ? mapStore.rawVehicles.filter(v => v.lineId === toValue(lineId) && (!v.timestamp || now.value - v.timestamp <= MAX_AGE_MS))
        : [])
    return { buses, state }
}
