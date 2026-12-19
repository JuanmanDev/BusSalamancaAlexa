/**
 * Knows when the page comes back after being away, and keeps one clock for the whole app.
 *
 * Everything this app shows is a photo of a moving system: arrivals, bus positions, the user's
 * place on the map. When the phone switches app, locks, freezes the tab or restores the page from
 * the back/forward cache, the JavaScript world stops — and when it resumes, the photo is still on
 * screen as if it were live. Browsers report that return through several events (and on Android
 * usually more than one at once), so they are all listened to here and coalesced into a single
 * "resume" that tells how long the page was away. Stores invalidate and refetch on it.
 *
 * Timers are also a liability while away: they are throttled, then frozen, then fire in a burst.
 * `visible` lets pollers pause instead, and `now` gives every component the same second without
 * each one running its own interval.
 */

export type ResumeReason = 'visible' | 'bfcache' | 'focus' | 'online' | 'resume' | 'clock-jump'

export interface ResumeInfo {
    /** Every event that announced this return, in arrival order. */
    reasons: ResumeReason[]
    /** How long the page was hidden, frozen, blurred or asleep, best estimate, in ms. */
    awayMs: number
    at: number
}

type ResumeListener = (info: ResumeInfo) => void

const HEARTBEAT_MS = 5_000
// A heartbeat that arrives this late means timers were stopped: the device slept or the tab was
// frozen without any of the events below firing (seen on Android with the screen off).
const CLOCK_JUMP_MS = 20_000
const COALESCE_MS = 60

const visible = ref(true)
const now = ref(Date.now())
const resumeCount = ref(0)
const lastResume = shallowRef<ResumeInfo | null>(null)
const listeners = new Set<ResumeListener>()

let installed = false
let awaySince: number | null = null
let lastBeat = 0
let pendingReasons: ResumeReason[] = []
let pendingAwayMs = 0
let flushTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null

function markAway(at = Date.now()) {
    if (awaySince === null || at < awaySince) awaySince = at
}

function queue(reason: ResumeReason, awayMs?: number) {
    const at = Date.now()
    if (!pendingReasons.includes(reason)) pendingReasons.push(reason)
    const measured = awayMs ?? (awaySince !== null ? at - awaySince : 0)
    pendingAwayMs = Math.max(pendingAwayMs, measured)
    if (flushTimer) return
    flushTimer = setTimeout(flush, COALESCE_MS)
}

function flush() {
    flushTimer = null
    const info: ResumeInfo = { reasons: pendingReasons, awayMs: pendingAwayMs, at: Date.now() }
    pendingReasons = []
    pendingAwayMs = 0
    awaySince = null
    lastBeat = info.at
    now.value = info.at
    resumeCount.value++
    lastResume.value = info
    for (const listener of listeners) {
        try {
            listener(info)
        } catch (e) {
            console.error('[lifecycle] resume listener failed', e)
        }
    }
}

function startClock() {
    if (clockTimer) return
    now.value = Date.now()
    clockTimer = setInterval(() => { now.value = Date.now() }, 1000)
}

function stopClock() {
    if (!clockTimer) return
    clearInterval(clockTimer)
    clockTimer = null
}

export function installAppLifecycle() {
    if (installed || typeof window === 'undefined') return
    installed = true

    visible.value = document.visibilityState !== 'hidden'
    lastBeat = Date.now()
    if (visible.value) startClock()

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            visible.value = false
            markAway()
            stopClock()
        } else {
            visible.value = true
            startClock()
            queue('visible')
        }
    })

    // `persisted` means the page came back from the back/forward cache: the whole JS state is the
    // one it had when the user left, maybe hours ago. A non-persisted pageshow is the first load.
    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            visible.value = document.visibilityState !== 'hidden'
            if (visible.value) startClock()
            queue('bfcache')
        }
    })
    window.addEventListener('pagehide', () => markAway())

    // Desktop: the window can stay visible behind another one. Data keeps polling then, so a
    // focus only refreshes what has aged; the listener decides with `awayMs`.
    window.addEventListener('blur', () => markAway())
    window.addEventListener('focus', () => queue('focus'))

    window.addEventListener('online', () => queue('online'))

    // Page Lifecycle API (Chrome, Android): the tab was frozen and is running again.
    document.addEventListener('freeze', () => markAway())
    document.addEventListener('resume', () => queue('resume'))

    setInterval(() => {
        const at = Date.now()
        const gap = at - lastBeat
        lastBeat = at
        if (gap > CLOCK_JUMP_MS && document.visibilityState !== 'hidden') {
            queue('clock-jump', gap)
        }
    }, HEARTBEAT_MS)
}

/**
 * `onResume` registers for the lifetime of the calling component (or forever outside one) and
 * returns the function that unregisters it.
 */
export function useAppLifecycle() {
    if (import.meta.client) installAppLifecycle()

    function onResume(listener: ResumeListener) {
        listeners.add(listener)
        const off = () => listeners.delete(listener)
        if (getCurrentInstance()) onBeforeUnmount(off)
        return off
    }

    return {
        visible: readonly(visible),
        now: readonly(now),
        resumeCount: readonly(resumeCount),
        lastResume: readonly(lastResume),
        onResume,
    }
}
