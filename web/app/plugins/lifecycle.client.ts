// Listen for the page coming back from the background before anything renders, so a page
// restored from the back/forward cache is caught even if no component is mounted yet.
export default defineNuxtPlugin(() => {
    installAppLifecycle()
})
