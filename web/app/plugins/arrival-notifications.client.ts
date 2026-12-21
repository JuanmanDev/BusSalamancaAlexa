import { setupArrivalNotifications } from '~/composables/useArrivalNotification'

/**
 * Arrival alerts' system notifications, once for the whole app and whatever the layout: the
 * worker's updates become notifications, and the service worker's taps and buttons
 * (public/notification-sw.js) reach the page from here.
 */
export default defineNuxtPlugin((nuxtApp) => {
    setupArrivalNotifications(nuxtApp)
})
