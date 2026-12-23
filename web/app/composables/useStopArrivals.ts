import type { StopArrivalsView } from '~/stores/arrivals'

/**
 * The live arrivals of one stop for as long as the calling component is mounted. The stop can
 * change (a page reused for another stop); the subscription follows it.
 */
export function useStopArrivals(stopId: MaybeRefOrGetter<string | null | undefined>) {
    const store = useArrivalsStore()
    const { now } = useAppLifecycle()

    // The browser's first drawing has to be the server's, so it counts from the server's time.
    const drawnAt = useState('arrivals-drawn-at', () => Date.now())
    const settled = ref(import.meta.client && !useNuxtApp().isHydrating)
    onMounted(() => { settled.value = true })

    // Asking for newer ones shows as "updating…", which the server did not draw: once mounted.
    if (import.meta.client) {
        watch(() => settled.value ? toValue(stopId) : null, (id, _old, onCleanup) => {
            if (!id) return
            onCleanup(store.subscribe(id))
        }, { immediate: true })
    }

    const view = computed<StopArrivalsView>(() => store.view(toValue(stopId), settled.value ? now.value : drawnAt.value))

    function refresh() {
        const id = toValue(stopId)
        if (id) return store.refresh([id])
    }

    return { view, refresh }
}
