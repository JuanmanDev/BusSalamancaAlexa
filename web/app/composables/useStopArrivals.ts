import type { StopArrivalsView } from '~/stores/arrivals'

/**
 * The live arrivals of one stop for as long as the calling component is mounted. The stop can
 * change (a page reused for another stop); the subscription follows it.
 */
export function useStopArrivals(stopId: MaybeRefOrGetter<string | null | undefined>) {
    const store = useArrivalsStore()
    const { now } = useAppLifecycle()

    if (import.meta.client) {
        watch(() => toValue(stopId), (id, _old, onCleanup) => {
            if (!id) return
            onCleanup(store.subscribe(id))
        }, { immediate: true })
    }

    const view = computed<StopArrivalsView>(() => store.view(toValue(stopId), now.value))

    function refresh() {
        const id = toValue(stopId)
        if (id) return store.refresh([id])
    }

    return { view, refresh }
}
