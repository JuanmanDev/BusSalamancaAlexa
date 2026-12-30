/**
 * What moves when the page changes, on top of Nuxt's own view transition:
 *
 * - What was chosen in a list, a card or the map's banner travels to the heading of its page, and
 *   back: its name (`data-vt`), its number with the square behind it (`data-vt-badge`) and, from
 *   the map, the card itself (`data-vt-card`). Both ends carry the same value: "stop:28", "line:9".
 *   Between a stop and a line, each one's heading also goes to its place on the other's page.
 *   Only what takes part gets a `view-transition-name`, and only while it lasts: two elements with
 *   one name cancel the whole transition, and a name on every row makes the browser photograph
 *   hundreds of them.
 * - Between sections, the new page's `.page-column` comes in from the side it is on in the menu.
 *   The map stays still behind it.
 */
const SECTIONS = ['lines', 'stops', 'map', 'route']
const PARTS = [['data-vt', 'vt-title'], ['data-vt-badge', 'vt-badge'], ['data-vt-card', 'vt-card']] as const

export default defineNuxtPlugin({
    name: 'view-transition-names',
    // Before Nuxt's own plugin: its `page:finish` hook lets the browser look at the new page.
    enforce: 'pre',
    setup(nuxtApp) {
        if (!document.startViewTransition) return
        const root = document.documentElement
        const router = useRouter()

        let toPath = ''
        let fromPath = ''
        let clicked: Element | null = null
        let running: ViewTransition | null = null
        let named: HTMLElement[] = []
        let goingBack = false

        addEventListener('click', (e) => { clicked = e.target as Element | null }, { capture: true })
        addEventListener('popstate', () => { goingBack = true })
        router.afterEach(() => { if (!running) goingBack = false })
        router.beforeEach((to, from) => {
            toPath = to.path
            fromPath = from.path
        })

        const subject = (path: string) => {
            const found = /\/(stop|line)\/([^/]+?)(?:\/buses)?\/?$/.exec(path)
            return found ? `${found[1]}:${decodeURIComponent(found[2]!)}` : null
        }
        /** Place in the menu; pages outside it come after every section. */
        const place = (path: string) => {
            const bare = path.replace(/^\/[a-z]{2}(?=\/|$)/, '')
            if (!bare || bare === '/') return 0
            const i = SECTIONS.indexOf(bare.split('/')[1]!)
            return i < 0 ? SECTIONS.length + 1 : i + 1
        }

        function clearNames() {
            for (const el of named) el.style.viewTransitionName = ''
            named = []
        }

        /** The one being opened first, then the one being left. */
        const subjects = () => [...new Set([subject(toPath), subject(fromPath)])].filter(key => key !== null)

        /**
         * Names the elements of each subject the person is looking at: the ones they clicked, if
         * any. With `only`, just those that have another end among these names.
         */
        function nameParts(scope: ParentNode, only?: Set<string>) {
            subjects().forEach((key, i) => PARTS.forEach(([attribute, part]) => {
                const name = i ? `${part}-from` : part
                if (only && !only.has(name)) return
                const inView = [...scope.querySelectorAll<HTMLElement>(`[${attribute}="${CSS.escape(key)}"]`)].filter((el) => {
                    const r = el.getBoundingClientRect()
                    return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
                        && el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false
                })
                const el = inView.find(e => clicked && e.closest('a, article, .glass-card')?.contains(clicked)) ?? inView[0]
                if (!el || el.style.viewTransitionName) return
                el.style.viewTransitionName = name
                named.push(el)
            }))
        }

        nuxtApp.hook('page:view-transition:start', (transition) => {
            running = transition
            clearNames()
            delete root.dataset.pageFrom
            // The layout's own animations (leaving the full map) would be photographed half way.
            root.dataset.pageChange = ''
            nameParts(document)
            const done = () => {
                if (running !== transition) return
                running = null
                clicked = null
                clearNames()
                delete root.dataset.pageChange
                delete root.dataset.pageFrom
            }
            transition.finished.then(done, done)
        })

        nuxtApp.hook('page:finish', () => {
            if (!running) return
            const names = new Set(named.map(el => el.style.viewTransitionName))
            clearNames()
            // Nuxt scrolls a moment later. The browser has to see the new page already in its place,
            // or a title above the screen would be left out and the page would jump half way.
            if (!location.hash) {
                const saved = goingBack ? history.state?.scroll : null
                scrollTo({ left: saved?.left ?? 0, top: saved?.top ?? 0, behavior: 'instant' })
            }
            goingBack = false
            nameParts(document.querySelector('main') ?? document, names)
            const step = place(toPath) - place(fromPath)
            if (!subjects().length && step) root.dataset.pageFrom = step > 0 ? 'end' : 'start'
        })
    },
})
