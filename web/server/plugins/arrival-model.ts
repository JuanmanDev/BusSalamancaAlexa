import { saveArrivalModelNow } from '../utils/arrivalPredictor'
import { flushArchive } from '../utils/observationArchive'
import { saveSegmentTimes } from '../utils/segmentTimesStore'

/**
 * The arrival model is saved every two minutes; this saves it once more when the server shuts
 * down (a deploy sends SIGTERM), so a restart does not lose what was learned since the last save.
 * The history, written once a minute, and the times between stops, the same.
 */
export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('close', async () => {
        await Promise.all([saveArrivalModelNow(), saveSegmentTimes(), flushArchive()])
    })
})
