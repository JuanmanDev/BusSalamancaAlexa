import placesFile from '../assets/places.json'
import { loadStops } from './catalogues'
import { decodePlaces, searchPlaces, type Place, type PlaceSearchResult, type PlaceStop, type RawPlace } from './placeSearch'

let decoded: Place[] | undefined

/** The streets and places of Salamanca, decoded once (see scripts/build-places.mjs). */
export function salamancaPlaces(): Place[] {
  decoded ??= decodePlaces((placesFile as unknown as { places: RawPlace[] }).places)
  return decoded
}

export const PLACES_ATTRIBUTION = (placesFile as { attribution: string }).attribution

/** Stops by name, then streets with their nearest stops, against the last good stop catalogue. */
export async function findPlaces(query: string): Promise<PlaceSearchResult | null> {
  const catalogue = await loadStops()
  if (!catalogue.length) return null
  const stops: PlaceStop[] = catalogue
    .filter(s => typeof s.latitude === 'number' && typeof s.longitude === 'number')
    .map(s => ({ id: String(s.id), name: s.name, lat: s.latitude as number, lng: s.longitude as number, lines: s.lines ?? [] }))
  return searchPlaces(query, salamancaPlaces(), stops)
}
