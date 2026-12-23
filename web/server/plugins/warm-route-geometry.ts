/**
 * The line shapes are worked out once and kept in memory, about a second of work, so after each
 * deploy the first caller would wait for them. The Echo Show map cannot wait long
 * (Alexa gives the skill 8 s), so build them once in the background as soon as the server is up.
 */
export default defineNitroPlugin(() => {
    if (import.meta.prerender) return
    setTimeout(() => {
        $fetch('/api/bus/all-lines-geometry')
            .then(() => console.log('[map] route geometry warmed'))
            .catch(error => console.warn('[map] could not warm route geometry:', error?.message ?? error))
            // The closures are matched against those shapes.
            .then(() => $fetch('/api/bus/closures')).catch(() => {})
    }, 5000).unref?.()
})
