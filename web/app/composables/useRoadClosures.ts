import type { RoadClosureArea } from '~/types/bus'

type ListedClosure = Omit<RoadClosureArea, 'parts'>

/** Shown while a later page asks again, so that the link to them does not come in late and push the page down. */
let lastKnown: ListedClosure[] = []

/**
 * Today's closed streets for lists, those on a bus line first. Where each one runs is left out of
 * the page: only the map needs it, and it has its own copy (stores/map.ts).
 */
export const useRoadClosures = () => {
    const request = useFetch('/api/bus/closures', {
        key: 'road-closures',
        lazy: true,
        default: (): ListedClosure[] => import.meta.client && !useNuxtApp().isHydrating ? lastKnown : [],
        transform: (list: RoadClosureArea[]): ListedClosure[] => list
            .map(({ parts, ...closure }) => closure)
            .sort((a, b) => Number(!a.lines.length) - Number(!b.lines.length)),
    })
    if (import.meta.client) watch(request.data, (list) => { if (list.length) lastKnown = list }, { immediate: true })
    return request
}
