import { matchPlace, placeScore, placeTokens, placeTypes, rankStopsByName, type MatchTier } from '../../shared/utils/stopNames.ts'

/**
 * "Paradas de la calle Pico de Jálama": a street with no stop of its own. The stop names only
 * carry the street they are on, so a name search finds nothing; the street's shape (from
 * OpenStreetMap, see scripts/build-places.mjs) says which stops are a short walk away.
 *
 * Pure: the places and the stops come in as arguments, so tests need neither files nor SIRI.
 */

export type PlaceKind = 'street' | 'square' | 'area' | 'landmark'

/** As stored in places.json: [name, kind, lines], each line a flat list of lat·1e5, lng·1e5. */
export type RawPlace = [string, PlaceKind, number[][]]

export interface Place {
  name: string
  kind: PlaceKind
  tokens: string[]
  types: string[]
  /** Polylines in degrees; a single point for areas and landmarks. */
  lines: [number, number][][]
}

export interface PlaceStop {
  id: string
  name: string
  lat: number
  lng: number
  lines?: string[]
}

export interface NearStop {
  id: string
  name: string
  meters: number
  lines: string[]
}

export interface PlaceMatch {
  name: string
  kind: PlaceKind
  tier: MatchTier
  /** placeScore against the query; compare with the stops' own. */
  score: number
  /** Closest stops to any point of the place, nearest first. */
  stops: NearStop[]
}

export interface PlaceSearchResult {
  /** Stops whose own name matches: the street has stops. */
  stops: { id: string, name: string, lines: string[], score: number }[]
  /** Streets and places that match, with the stops nearest to them. */
  places: PlaceMatch[]
  /**
   * A place names the query better than any stop does ("plaza mayor" is the square, not the stops
   * on Calle Mayor de Chamberí): a voice answer should lead with the place.
   */
  placesFirst: boolean
}

/** How far a stop can be from a street and still be offered as "near" it. */
export const NEAR_METERS = 900

const M_PER_DEG_LAT = 111_320
const M_PER_DEG_LNG = 111_320 * Math.cos(40.96 * Math.PI / 180)

export function decodePlaces(raw: RawPlace[]): Place[] {
  return raw.map(([name, kind, lines]) => ({
    name,
    kind,
    tokens: placeTokens(name),
    types: placeTypes(name),
    lines: lines.map((flat) => {
      const points: [number, number][] = []
      for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i]! / 1e5, flat[i + 1]! / 1e5])
      return points
    }),
  }))
}

function segmentMeters(px: number, py: number, a: [number, number], b: [number, number]): number {
  const ax = a[1] * M_PER_DEG_LNG, ay = a[0] * M_PER_DEG_LAT
  const bx = b[1] * M_PER_DEG_LNG, by = b[0] * M_PER_DEG_LAT
  const dx = bx - ax, dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Metres from a stop to the nearest point of the place's shape (not to its middle). */
export function metersToPlace(place: Place, lat: number, lng: number): number {
  const px = lng * M_PER_DEG_LNG, py = lat * M_PER_DEG_LAT
  let best = Infinity
  for (const line of place.lines) {
    if (line.length === 1) {
      best = Math.min(best, segmentMeters(px, py, line[0]!, line[0]!))
      continue
    }
    for (let i = 0; i + 1 < line.length; i++) best = Math.min(best, segmentMeters(px, py, line[i]!, line[i + 1]!))
  }
  return best
}

export function stopsNearPlace(place: Place, stops: PlaceStop[], limit: number, maxMeters = NEAR_METERS): NearStop[] {
  return stops
    .map(s => ({ id: s.id, name: s.name, lines: s.lines ?? [], meters: Math.round(metersToPlace(place, s.lat, s.lng)) }))
    .filter(s => s.meters <= maxMeters)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, limit)
}

/**
 * Stops named after the street first; then the matching places, each with its nearest stops.
 * A place only shows when some stop is within NEAR_METERS: a street in a village outside the
 * network is no answer to "where do I catch the bus".
 */
export function searchPlaces(
  query: string,
  places: Place[],
  stops: PlaceStop[],
  opts: { stopLimit?: number, placeLimit?: number, nearLimit?: number } = {},
): PlaceSearchResult {
  const { stopLimit = 5, placeLimit = 3, nearLimit = 3 } = opts
  const said = placeTokens(query)
  if (!said.length || said.join('').length < 3) return { stops: [], places: [], placesFirst: false }
  const saidTypes = placeTypes(query)
  let named = rankStopsByName(stops, query, stopLimit)

  const matches = places
    .map(place => ({ place, tier: matchPlace(said, place.tokens), score: placeScore(said, saidTypes, place.tokens, place.types) }))
    .filter(m => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, placeLimit * 4)

  const bestPlace = matches[0]?.score ?? 0
  // The query named a kind of street and a place of that kind fits better: stops on a street of
  // another kind are a wrong answer, not an extra one.
  if (saidTypes.length) named = named.filter(n => n.score >= bestPlace)
  const bestStop = named[0]?.score ?? 0

  const namedIds = new Set(named.map(n => String(n.stop.id)))
  const found: PlaceMatch[] = []
  const seen = new Set<string>()
  for (const { place, tier, score } of matches) {
    // A worse match than the stops already found by name adds noise, not help.
    if (score < bestStop) continue
    const near = stopsNearPlace(place, stops, nearLimit + namedIds.size)
    // The street's own stops are listed already; what is left is the rest of the walk.
    const others = near.filter(s => !namedIds.has(s.id)).slice(0, nearLimit)
    if (!others.length) continue
    const key = `${place.name}|${others.map(s => s.id).join(',')}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ name: place.name, kind: place.kind, tier, score, stops: others })
    if (found.length >= placeLimit) break
  }

  return {
    stops: named.map(n => ({ id: String(n.stop.id), name: n.stop.name, lines: n.stop.lines ?? [], score: n.score })),
    places: found,
    placesFirst: (found[0]?.score ?? 0) > bestStop,
  }
}
