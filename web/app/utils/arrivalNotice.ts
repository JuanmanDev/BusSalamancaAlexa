/**
 * What the system notification of an arrival alert shows, and when it may make a sound.
 *
 * Web notifications have no progress bar, so progress is drawn with characters. The notification
 * is replaced in place (same tag) on every poll; only crossing a milestone may alert again, and a
 * milestone never fires twice: SIRI moves a bus's time back and forth between polls (2 → 3 → 2
 * min), and buzzing on every wobble would make the alert worthless.
 *
 * Pure: no Nuxt, no DOM, so it is tested with node --test.
 */

/** 0: on its way · 1: two minutes or less. Arrival itself is its own notification. */
export type NoticeStage = 0 | 1

export const IMMINENT_MINUTES = 2
export const PROGRESS_CELLS = 10

export interface NoticeState {
    /** Highest stage already announced. */
    stage: NoticeStage
    /** Minutes to go when the alert was set: the bar's full length. */
    initialMins: number
}

export function noticeStage(mins: number): NoticeStage {
    return mins <= IMMINENT_MINUTES ? 1 : 0
}

/** The state an alert starts with: no alert for a stage it was set in (the user just tapped). */
export function startNotice(mins: number): NoticeState {
    return { stage: noticeStage(mins), initialMins: Math.max(1, Math.round(mins)) }
}

/** Share of the wait already gone, 0..1. A delay beyond the start empties the bar, honestly. */
export function progressFraction(mins: number, initialMins: number): number {
    if (!(initialMins > 0) || mins <= 0) return 1
    const f = 1 - mins / initialMins
    return Math.min(1, Math.max(0, f))
}

/** ▰▰▰▱▱▱▱▱▱▱ */
export function progressBar(fraction: number, cells = PROGRESS_CELLS): string {
    const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
    const filled = Math.round(f * cells)
    return '▰'.repeat(filled) + '▱'.repeat(cells - filled)
}

/**
 * The next state after a poll says `mins`, and whether this update should alert (sound/vibrate,
 * `renotify`) rather than replace the notification silently.
 */
export function advanceNotice(prev: NoticeState, mins: number): { state: NoticeState, alert: boolean } {
    const reached = noticeStage(mins)
    const stage = (reached > prev.stage ? reached : prev.stage) as NoticeStage
    return { state: { stage, initialMins: prev.initialMins }, alert: stage > prev.stage }
}

/**
 * Options for `showNotification`, given whether it should alert. `silent: true` together with
 * `vibrate` throws, and `renotify` needs a tag: both are kept consistent here.
 */
export function noticeAlertOptions(alert: boolean): { silent: boolean, renotify: boolean, vibrate?: number[] } {
    return alert
        ? { silent: false, renotify: true, vibrate: [200, 100, 200] }
        : { silent: true, renotify: false }
}

export const NOTICE_TAG_PREFIX = 'bus-notification-'

export function noticeTag(id: string): string {
    return `${NOTICE_TAG_PREFIX}${id}`
}
