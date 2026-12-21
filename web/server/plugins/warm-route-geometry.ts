/**
 * The route geometry is built from OSRM line by line and cached by Nitro in memory, so after each
 * deploy the first caller waits tens of seconds for it. The Echo Show map cannot wait that long
 * (Alexa gives the skill 8 s), so build it once in the background as soon as the server is up.
 */
export default defineNitroPlugin(() => {
    if (import.meta.prerender) return
    setTimeout(() => {
        $fetch('/api/bus/all-lines-geometry')
            .then(() => console.log('[map] route geometry warmed'))
            .catch(error => console.warn('[map] could not warm route geometry:', error?.message ?? error))
    }, 5000).unref?.()
})
