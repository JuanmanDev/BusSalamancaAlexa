/**
 * One thing on the page turning into another without changing page: a bus of a list into its card
 * over the map, and back. The look is the one of page changes (layouts/default.vue, `vt-card` and
 * `vt-badge`), whose names go on only while it lasts: two elements with one name cancel it all.
 */
const BADGE = '[data-bus-badge], [data-vt-badge]'

export async function morph(from: Element | null, update: () => void, to: () => Element | null): Promise<void> {
    const change = async () => {
        update()
        await nextTick()
    }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches && !useMapStore().forceAnimations
    if (!document.startViewTransition || still || !from) return change()

    const named: HTMLElement[] = []
    const name = (card: Element | null) => {
        for (const el of named.splice(0)) el.style.viewTransitionName = ''
        for (const [el, as] of [[card, 'vt-card'], [card?.querySelector(BADGE), 'vt-badge']] as [HTMLElement | null, string][]) {
            if (!el) continue
            el.style.viewTransitionName = as
            named.push(el)
        }
    }
    const root = document.documentElement
    name(from)
    // The layout's own animations would be photographed half way.
    root.dataset.pageChange = ''
    const transition = document.startViewTransition(async () => {
        await change()
        name(to())
    })
    // Skipped (another one started, the page was hidden): the change is made all the same.
    transition.ready.catch(() => {})
    await transition.finished.catch(() => {})
    name(null)
    delete root.dataset.pageChange
}
