// public/notification-sw.js
// Pulled into the generated service worker with `workbox.importScripts` (nuxt.config.ts).
// Classic script: no imports. Handles taps, buttons and dismissals of arrival-alert
// notifications. The page builds and shows them (it has the translations and the tracking);
// each one carries in `data` what this needs: { kind, id, url }.

const BUS_ALERT_CHANNEL = 'bus-notifications'

function isBusAlert(notification) {
    const data = notification && notification.data
    return !!data && (data.kind === 'bus-alert' || data.kind === 'bus-arrived') && typeof data.id === 'string'
}

/** Tell every open page to stop tracking this alert (only the page that owns it acts). */
function cancelTracking(id) {
    try {
        const channel = new BroadcastChannel(BUS_ALERT_CHANNEL)
        channel.postMessage({ type: 'cancel', id })
        channel.close()
    } catch (e) {
        // No BroadcastChannel: nothing to tell, the notification is closed anyway.
    }
}

function samePath(clientUrl, url) {
    try {
        return new URL(clientUrl).pathname.replace(/\/$/, '') === new URL(url, self.location.origin).pathname.replace(/\/$/, '')
    } catch (e) {
        return false
    }
}

/**
 * Bring the stop page up. A tab already there is focused. Otherwise an open tab is focused and
 * asked to go there through the app's router: it keeps the page (and the tracking running in it)
 * alive, where `client.navigate()` would reload it — and fails on tabs this worker does not
 * control. With no tab open, a new window is opened (the installed app's, if in scope).
 */
async function openStop(url) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const sameOrigin = windows.filter(c => {
        try { return new URL(c.url).origin === self.location.origin } catch (e) { return false }
    })

    const already = sameOrigin.find(c => samePath(c.url, url))
    if (already) {
        return already.focus()
    }

    const target = sameOrigin.find(c => c.focused)
        || sameOrigin.find(c => c.visibilityState === 'visible')
        || sameOrigin[0]
    if (target) {
        target.postMessage({ type: 'bus-alert-open', url })
        try {
            return await target.focus()
        } catch (e) {
            // Focusing may be refused; the page still got the message.
            return target
        }
    }

    return self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (event) => {
    const notification = event.notification
    if (!isBusAlert(notification)) return

    const { id, url } = notification.data
    notification.close()

    if (event.action === 'cancel') {
        cancelTracking(id)
        return
    }

    // The body or "View stop".
    event.waitUntil(openStop(url || '/'))
})

// Swiped away: the user does not want it. Without this, the next silent update (seconds later)
// would bring it back under the same tag. Browsers fire this only for closes by the user.
self.addEventListener('notificationclose', (event) => {
    const notification = event.notification
    if (!isBusAlert(notification) || notification.data.kind !== 'bus-alert') return
    cancelTracking(notification.data.id)
})
