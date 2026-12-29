import { startFeedReader } from '../utils/feedReader'
import { fetchSoapArrivals, soapReadAt } from '../utils/siri'
import { HUB_STOPS, learnFromReading } from '../utils/vehicle_aggregator'

/** The end-of-line wait that spoilt the estimates on 29 Dec 2026 shows here and at no hub. */
const ALSO = ['199']

/** Off unless asked for: every copy of this server would add its calls to the same service. */
export default defineNitroPlugin(() => {
    if (import.meta.prerender || process.env.HISTORY_READER !== '1') return
    startFeedReader({
        stops: [...HUB_STOPS, ...ALSO],
        lastReadAt: soapReadAt,
        // SOAP only: the operator's website already refuses this server, and is not to be asked day and night.
        read: async (stopId) => {
            const arrivals = await fetchSoapArrivals(stopId)
            learnFromReading(stopId, arrivals, Date.now())
            return arrivals.length
        },
        log: message => console.log(message),
    })
})
