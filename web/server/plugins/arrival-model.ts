import { saveArrivalModelNow } from '../utils/arrivalPredictor'

/**
 * The arrival model is saved every two minutes; this saves it once more when the server shuts
 * down (a deploy sends SIGTERM), so a restart does not lose what was learned since the last save.
 */
export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('close', async () => {
        await saveArrivalModelNow()
    })
})
