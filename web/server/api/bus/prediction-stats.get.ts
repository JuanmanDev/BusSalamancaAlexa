import { arrivalModel } from '../../utils/arrivalPredictor'
import { dayTypeOf, holidayOn } from '../../utils/serviceCalendar'
import { contextSignalProviders } from '../../utils/contextSignals'
import { CLOSURES_SOURCE, activeClosures } from '../../utils/trafficClosures'

/**
 * How the arrival model is doing, in the open: how much it has learned, and how far its
 * predictions and SIRI's landed from the real arrivals (each arrival is predicted before the
 * model learns from it).
 */
export default defineEventHandler((event) => {
    setResponseHeader(event, 'cache-control', 'no-store')
    const now = Date.now()
    return {
        model: arrivalModel().stats(),
        calendar: { dayType: dayTypeOf(now), holiday: holidayOn(now) },
        contextSignals: contextSignalProviders().map(p => p.id),
        /** Streets the city has closed today, and the lines whose route runs along them. */
        closures: { source: CLOSURES_SOURCE, today: activeClosures(now) },
    }
})
