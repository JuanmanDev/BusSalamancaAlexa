import type { Ref } from 'vue'
import type { BusLine, BusStop } from '~/types/bus'

/** What the pages of a line share. Throws the 404 when there is no such line. */
export function useLineInfo(lineId: Ref<string>, allLines: Ref<BusLine[] | null | undefined>, allStops: Ref<BusStop[] | null | undefined>) {
    const lineInfo = computed(() => allLines.value?.find(l => l.id === lineId.value))
    const lineStops = computed(() => (allStops.value ?? [])
        .filter(s => Array.isArray(s.lines) && s.lines.includes(lineId.value))
        .sort((a, b) => parseInt(a.id) - parseInt(b.id)))
    /** Empty when the order of the stops is not known. */
    const directions = computed(() => listedDirections(lineInfo.value, lineStops.value))
    const routeParts = computed(() => {
        const [origin, ...rest] = lineInfo.value?.name.split(' - ') ?? []
        return origin && rest.length ? { origin: origin.trim(), destination: rest.join(' - ').trim() } : null
    })

    // Some lines (night, reinforcements) are only known from the stops that name them. An empty
    // catalogue says nothing: SIRI has none at night.
    if (allLines.value?.length && allStops.value?.length && !lineInfo.value && !lineStops.value.length) {
        throw createError({ statusCode: 404, statusMessage: 'Line not found', fatal: true })
    }
    return { lineInfo, lineStops, directions, routeParts }
}
