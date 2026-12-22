import { findPlaces, PLACES_ATTRIBUTION } from '../../utils/places'

/**
 * Search by street: `/api/bus/places?q=calle pico de jalama`.
 *
 * Answers the stops whose name is on that street and, when the street has none (or as further
 * options), the streets and places that match with the stops nearest to them. Used by the
 * website's search and by the Alexa skill. The app does not log queries (they can be someone's
 * street), but the reverse proxy's access log records URLs like any other request; the skill only
 * ever sends a street name, never a house number.
 */
export default defineEventHandler(async (event) => {
  const q = String(getQuery(event).q ?? '').trim().slice(0, 80)
  if (q.length < 3) return { query: q, stops: [], places: [], attribution: PLACES_ATTRIBUTION }
  const result = await findPlaces(q)
  if (result === null) {
    // No stop catalogue (SIRI serves none at night and nothing was kept): an empty answer would
    // read as "no stops there". Fail, so callers fall back and nothing caches the gap.
    throw createError({ statusCode: 503, statusMessage: 'Stop catalogue unavailable upstream' })
  }
  setResponseHeader(event, 'cache-control', 'public, max-age=300')
  return { query: q, ...result, attribution: PLACES_ATTRIBUTION }
})
