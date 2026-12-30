import { arrivalModel } from '../../utils/arrivalPredictor'
import { feedReaderStats } from '../../utils/feedReader'
import { archiveStats } from '../../utils/observationArchive'
import { segmentTimes } from '../../utils/segmentTimesStore'
import { dayTypeOf, holidayOn } from '../../utils/serviceCalendar'
import { contextSignalProviders } from '../../utils/contextSignals'
import { CLOSURES_SOURCE, activeClosures } from '../../utils/trafficClosures'

/**
 * How the arrival model is doing, in the open: how much it has learned, and how far its
 * predictions and SIRI's landed from the real arrivals (each arrival is predicted before the
 * model learns from it).
 */
export default defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store')
    const now = Date.now()
    return {
        model: arrivalModel().stats(),
        /** How much is known of the time between stops, which places the buses on the map. */
        segments: segmentTimes().stats(),
        /** The permanent record of what the feed said: whether it is being written, and how much there is. */
        history: await archiveStats(),
        /** The reader that fills the history when nobody is looking; null where it is off. */
        reader: feedReaderStats(),
        calendar: { dayType: dayTypeOf(now), holiday: holidayOn(now) },
        contextSignals: contextSignalProviders().map(p => p.id),
        /** Streets the city has closed today, and the lines whose route runs along them. */
        closures: { source: CLOSURES_SOURCE, today: activeClosures(now) },
    }
})
