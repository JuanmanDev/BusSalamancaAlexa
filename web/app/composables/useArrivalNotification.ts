import { ref } from 'vue'
import type { NuxtApp } from '#app'
import type { BusStop } from '~/types/bus'
import {
    advanceNotice, noticeAlertOptions, noticeTag, progressBar, progressFraction, startNotice,
    NOTICE_TAG_PREFIX, type NoticeState,
} from '~/utils/arrivalNotice'
import type { ArrivalStatus, ArrivalView } from '~/utils/liveArrivals'

export interface TrackedNotification {
    id: string
    lineId: string
    stopId: string
    /** Stop name, when the catalogue was loaded at the time the alert was set. */
    stopName?: string
    /** Locale-aware path of the stop page, opened from the notification. */
    url?: string
    destination: string
    targetTime: number // The original expected arrival time timestamp to uniquely identify the bus
    vehicleRef?: string
    minutesRemaining?: number
    /** SIRI's time for the bus (identifies it between polls). */
    expectedArrival?: string
    /** The time the minutes count down to (the server's prediction), as on the arrivals list. */
    arrivalAt?: string
    isEstimate?: boolean
    /** Not 'ok': the feed's time is not to be trusted and the minutes are our own estimate. */
    status?: ArrivalStatus
}

/** What the list shows of an unconfirmed bus, for the notice sent before the worker answers. */
export type UnconfirmedSeed = Required<Pick<TrackedNotification, 'status' | 'minutesRemaining' | 'arrivalAt'>>

/** Same channel name as public/notification-sw.js. */
const BUS_ALERT_CHANNEL = 'bus-notifications'
const ICON = '/notification-icon.png'
const BADGE = '/notification-badge.png'

// Global state to keep it alive across components
const activeNotifications = ref<TrackedNotification[]>([])
const noticeStates = new Map<string, NoticeState>()
let worker: Worker | null = null
let app: NuxtApp | null = null

function translate(key: string, params?: Record<string, unknown>): string {
    const i18n = app?.$i18n as unknown as { t: (k: string, p?: Record<string, unknown>) => string } | undefined
    return i18n ? i18n.t(key, params ?? {}) : key
}

function currentLocale(): string | undefined {
    const locale = (app?.$i18n as unknown as { locale?: { value?: string } } | undefined)?.locale?.value
    return locale || undefined
}

// Initialize worker only once per client
function initWorker() {
    if (typeof window === 'undefined') return
    if (!worker) {
        worker = new Worker('/notificationWorker.js')

        worker.onmessage = (e) => {
            const { type, payload } = e.data

            if (type === 'NOTIFICATION_UPDATE') {
                updateNotificationContent(payload)
            } else if (type === 'NOTIFICATION_ARRIVED') {
                handleBusArrived(payload)
            } else if (type === 'NOTIFICATION_ENDED') {
                // An unconfirmed bus left the list: closed without saying it arrived.
                removeTracked(payload.id)
            }
        }
    }
}

function stopWorker() {
    if (worker) {
        worker.postMessage({ type: 'STOP_ALL' })
        worker.terminate()
        worker = null
    }
}

// ---------- System notifications ----------

/**
 * The service worker registration to show notifications through, once it is active. On Android
 * `new Notification()` throws; only `registration.showNotification()` works there, and only it
 * supports action buttons. `getRegistration()` first: `ready` never settles without a worker.
 */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
    try {
        const reg = await navigator.serviceWorker.getRegistration()
        if (!reg) return null
        if (reg.active) return reg
        return await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
        ])
    } catch {
        return null
    }
}

function notificationsGranted(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
}

async function showSystemNotification(title: string, options: Record<string, unknown>, stillWanted: () => boolean = () => true) {
    if (!notificationsGranted()) return
    const reg = await activeRegistration()
    // Cancelled while waiting for the worker: showing it now would bring back a closed alert.
    if (!stillWanted()) return
    if (reg) {
        try {
            await reg.showNotification(title, options as unknown as NotificationOptions)
            return
        } catch (e) {
            console.warn('[notifications] showNotification failed', e)
        }
    }
    // No service worker (desktop only): no buttons there, and passing them throws.
    try {
        const { actions: _actions, ...rest } = options
        const shown = new Notification(title, rest as unknown as NotificationOptions)
        const url = (options.data as { url?: string } | undefined)?.url
        shown.onclick = () => {
            window.focus()
            shown.close()
            if (url && app) void app.runWithContext(() => navigateTo(url))
        }
    } catch (e) {
        console.warn('[notifications] Notification failed', e)
    }
}

async function closeSystemNotifications(filter: (n: Notification) => boolean) {
    const reg = await activeRegistration()
    if (!reg) return
    try {
        const shown = await reg.getNotifications()
        shown.filter(filter).forEach(n => n.close())
    } catch {
        // Nothing to close.
    }
}

function closeSystemNotification(id: string) {
    const tag = noticeTag(id)
    return closeSystemNotifications(n => n.tag === tag)
}

function clockTime(iso?: string): string {
    if (!iso) return ''
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' })
}

function lineLabel(item: TrackedNotification): string {
    return item.destination
        ? translate('notifications.line_destination', { line: item.lineId, destination: item.destination })
        : translate('map.line_single', { id: item.lineId })
}

function stopLabel(item: TrackedNotification): string {
    return translate('notifications.push_stop', { stop: item.stopName ? `${item.stopName} (${item.stopId})` : item.stopId })
}

/**
 * The live notification of an alert: minutes and line in the title, a bar and the clock time in
 * the first line of the body (the one Android shows collapsed), the stop in the second.
 * `timestamp` is the arrival time, so that the notification's own time stamp still says when the
 * bus is due if our updates stop while the app is in the background (how it is rendered is up to
 * the platform).
 */
async function showProgressNotification(item: TrackedNotification, alert: boolean) {
    const mins = item.minutesRemaining ?? Math.max(0, Math.round((item.targetTime - Date.now()) / 60000))
    const state = noticeStates.get(item.id) ?? startNotice(mins)
    const when = mins === 0
        ? translate('notifications.push_now')
        : translate('notifications.push_minutes', { mins })
    const title = `${when} · ${lineLabel(item)}`

    const at = item.arrivalAt ?? item.expectedArrival
    const clock = clockTime(at)
    const estimate = item.isEstimate ? ` ${translate('notifications.estimate_suffix')}` : ''
    const firstLine = `${progressBar(progressFraction(mins, state.initialMins))}  ${clock ? translate('notifications.push_eta', { time: clock }) : ''}${estimate}`.trimEnd()
    const atMs = at ? Date.parse(at) : NaN

    await showSystemNotification(title, {
        body: `${firstLine}\n${stopLabel(item)}`,
        tag: noticeTag(item.id),
        icon: ICON,
        badge: BADGE,
        lang: currentLocale(),
        ...(Number.isFinite(atMs) ? { timestamp: atMs } : {}),
        data: { kind: 'bus-alert', id: item.id, url: item.url, stopId: item.stopId, lineId: item.lineId },
        actions: [
            { action: 'view', title: translate('notifications.view_stop') },
            { action: 'cancel', title: translate('notifications.action_cancel') },
        ],
        ...noticeAlertOptions(alert),
    }, () => activeNotifications.value.some(n => n.id === item.id))
}

async function showArrivedNotification(item: TrackedNotification) {
    await showSystemNotification(translate('notifications.push_arrived_title', { line: item.lineId }), {
        body: `${lineLabel(item)}\n${stopLabel(item)}`,
        tag: noticeTag(item.id),
        icon: ICON,
        badge: BADGE,
        lang: currentLocale(),
        timestamp: Date.now(),
        data: { kind: 'bus-arrived', id: item.id, url: item.url, stopId: item.stopId, lineId: item.lineId },
        actions: [{ action: 'view', title: translate('notifications.view_stop') }],
        ...noticeAlertOptions(true),
    })
}

// ---------- Worker messages ----------

function updateNotificationContent(payload: any) {
    const item = activeNotifications.value.find(n => n.id === payload.id)
    if (!item) return

    item.minutesRemaining = payload.minutesRemaining
    item.isEstimate = payload.isEstimate
    item.status = payload.status
    item.expectedArrival = payload.expected
    item.arrivalAt = payload.arrivalAt ?? payload.expected
    item.targetTime = payload.targetTime || item.targetTime
    if (payload.destination) item.destination = payload.destination

    const prev = noticeStates.get(item.id) ?? startNotice(payload.minutesRemaining)
    const { state, alert } = advanceNotice(prev, payload.minutesRemaining)
    noticeStates.set(item.id, state)
    void showProgressNotification(item, alert)
}

function handleBusArrived(payload: any) {
    const item = activeNotifications.value.find(n => n.id === payload.id)
    activeNotifications.value = activeNotifications.value.filter(n => n.id !== payload.id)
    noticeStates.delete(payload.id)
    // Replaces the live notification (same tag), with sound.
    if (item) void showArrivedNotification(item)
}

function removeTracked(id: string) {
    activeNotifications.value = activeNotifications.value.filter(n => n.id !== id)
    noticeStates.delete(id)
    worker?.postMessage({ type: 'REMOVE_TRACKING', payload: { id } })
    void closeSystemNotification(id)
}

// ---------- Wiring (once per client, from the plugin) ----------

let wired = false

/**
 * Called once by plugins/arrival-notifications.client.ts. Listens to the service worker (a
 * notification's "Cancel" button or a swipe cancels the alert; a tap on a tab that is not on the
 * stop page navigates it there) and catches up as soon as the page is visible again.
 */
export function setupArrivalNotifications(nuxtApp: NuxtApp) {
    app = nuxtApp
    if (wired || typeof window === 'undefined') return
    wired = true

    // Tracking lives in this page's memory: a notification left from an earlier page load shows
    // stale minutes and its buttons would do nothing. Live ones (kind bus-alert) go; a final
    // "arriving" one stays.
    void closeSystemNotifications(n => n.tag.startsWith(NOTICE_TAG_PREFIX) && (n.data as { kind?: string } | null)?.kind === 'bus-alert')

    if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel(BUS_ALERT_CHANNEL)
        channel.onmessage = (e: MessageEvent) => {
            if (e.data?.type === 'cancel' && typeof e.data.id === 'string') {
                if (activeNotifications.value.some(n => n.id === e.data.id)) removeTracked(e.data.id)
            }
        }
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
            if (e.data?.type === 'bus-alert-open' && typeof e.data.url === 'string' && e.data.url.startsWith('/') && !e.data.url.startsWith('//')) {
                void nuxtApp.runWithContext(() => navigateTo(e.data.url))
            }
        })
        navigator.serviceWorker.startMessages?.()
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && activeNotifications.value.length) {
            worker?.postMessage({ type: 'CHECK_NOW' })
        }
    })
}

// ---------- Composable ----------

/** SIRI moves a bus's expected time on every poll; within this, it is still the same bus. */
const SAME_BUS_WITHIN_MS = 4 * 60_000

/**
 * The tracked notification for this bus, if any. A tracked bus is known by its vehicle when the
 * feed names one, else by its expected time: the id keeps the time tracking started with, and
 * SIRI's time drifts with every poll, so comparing ids made the bell switch itself off after the
 * first update and a second tap start a duplicate.
 */
function findTracked(lineId: string, stopId: string, targetTime: number, vehicleRef?: string): TrackedNotification | undefined {
    return activeNotifications.value.find((n) => {
        if (n.lineId !== lineId || n.stopId !== stopId) return false
        if (vehicleRef && n.vehicleRef) return n.vehicleRef === vehicleRef
        const latest = n.expectedArrival ? Date.parse(n.expectedArrival) : NaN
        return Math.abs(n.targetTime - targetTime) <= SAME_BUS_WITHIN_MS
            || (Number.isFinite(latest) && Math.abs(latest - targetTime) <= SAME_BUS_WITHIN_MS)
    })
}

/**
 * Arrival alerts. The system notifications are driven from the plugin, once for the whole app;
 * every arrivals list only reads and toggles the shared state.
 */
export function useArrivalNotification() {
    const { t } = useI18n()
    const toast = useToast()
    const localePath = useLocalePath()
    const { data: allStops } = useNuxtData<BusStop[]>('all-stops')

    function isTracking(lineId: string, stopId: string, targetTime: number, vehicleRef?: string) {
        return findTracked(lineId, stopId, targetTime, vehicleRef) !== undefined
    }

    async function toggleTracking(lineId: string, stopId: string, destination: string, targetTime: number, expectedArrivalStr: string, vehicleRef?: string, seed?: UnconfirmedSeed) {
        const tracked = findTracked(lineId, stopId, targetTime, vehicleRef)
        if (tracked) {
            removeTracked(tracked.id)
        } else {
            await startTracking(lineId, stopId, destination, targetTime, expectedArrivalStr, vehicleRef, seed)
        }
    }

    async function startTracking(lineId: string, stopId: string, destination: string, targetTime: number, expectedArrivalStr: string, vehicleRef?: string, seed?: UnconfirmedSeed) {
        if (typeof window === 'undefined') return

        // Asked on the tap itself: nothing may be awaited before this, or the browser no
        // longer counts it as a user gesture and refuses to prompt.
        const supported = 'Notification' in window
        let permission: NotificationPermission | 'unsupported' = supported ? Notification.permission : 'unsupported'
        if (permission === 'default') {
            try {
                permission = await Notification.requestPermission()
            } catch {
                permission = 'default'
            }
        }

        // A second tap while the prompt was open
        if (findTracked(lineId, stopId, targetTime, vehicleRef)) return

        // Followed in the app (Notification Centre, bell) whatever the answer; the system
        // notification is extra.
        const id = `${lineId}_${stopId}_${targetTime}`
        const stopName = allStops.value?.find(s => s.id === stopId)?.name
        const item: TrackedNotification = {
            id, lineId, stopId, stopName, url: localePath(`/stop/${stopId}`),
            destination, targetTime, expectedArrival: expectedArrivalStr, vehicleRef,
            ...(seed ? { ...seed, isEstimate: true } : {}),
        }
        activeNotifications.value.push(item)
        // The bar's length (noticeStates) is set by the worker's first answer: its minutes come
        // from the server's prediction, which can differ from SIRI's time known here.

        initWorker()
        worker?.postMessage({
            type: 'ADD_TRACKING',
            payload: { id, lineId, stopId, destination, targetTime, vehicleRef, status: seed?.status }
        })

        if (permission === 'granted') {
            // At once, with what is known; the worker's first answer follows in a moment.
            const tracked = activeNotifications.value.find(n => n.id === id)
            if (tracked) void showProgressNotification(tracked, false)
            toast.add({
                title: t('notifications.following_line', { line: lineId }),
                description: t('notifications.will_notify'),
                color: 'primary',
                icon: 'i-lucide-bell-ring'
            })
        } else if (permission === 'denied') {
            toast.add({
                title: t('notifications.permission_denied'),
                description: t('notifications.permission_blocked_desc'),
                color: 'warning',
                icon: 'i-lucide-bell-off',
                duration: 8000,
            })
        } else if (permission === 'default') {
            toast.add({
                title: t('notifications.permission_dismissed'),
                description: t('notifications.permission_dismissed_desc'),
                color: 'neutral',
                icon: 'i-lucide-bell-off',
            })
        } else {
            toast.add({
                title: t('notifications.unsupported_browser'),
                description: t('notifications.in_app_only'),
                color: 'warning',
                icon: 'i-lucide-bell-off',
            })
        }
    }

    function stopTracking(lineId: string, stopId: string, targetTime?: number) {
        if (targetTime !== undefined) {
            const tracked = findTracked(lineId, stopId, targetTime)
            if (tracked) removeTracked(tracked.id)
        } else {
            // fallback if someone just passes lineId and stopId for some reason (e.g. from Notifications Center where targetTime might be accessed differently)
            activeNotifications.value
                .filter(n => n.lineId === lineId && n.stopId === stopId)
                .forEach(m => removeTracked(m.id))
        }
    }

    function stopAllTracking() {
        const ids = activeNotifications.value.map(n => n.id)
        activeNotifications.value = []
        noticeStates.clear()
        stopWorker()
        const tags = new Set(ids.map(noticeTag))
        void closeSystemNotifications(n => tags.has(n.tag))
    }

    /** Starts or stops the alert of a bus on an arrivals list. */
    function toggleArrival(stopId: string, arrival: ArrivalView) {
        return toggleTracking(
            arrival.lineId, stopId, arrival.destination, arrival.siriAt,
            new Date(arrival.siriAt).toISOString(), arrival.vehicleRef ?? undefined,
            arrival.status === 'ok' ? undefined : { status: arrival.status, minutesRemaining: arrival.minutes, arrivalAt: new Date(arrival.at).toISOString() },
        )
    }

    return {
        activeNotifications,
        toggleArrival,
        isTracking,
        toggleTracking,
        startTracking,
        stopTracking,
        stopAllTracking,
        removeTracked,
    }
}
