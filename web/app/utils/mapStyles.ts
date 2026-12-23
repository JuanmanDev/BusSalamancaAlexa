/** The looks of the base map a person can choose in settings. */
import type { StyleSpecification } from 'maplibre-gl'

export const MAP_STYLE_IDS = ['auto', 'white', 'positron', 'bright', 'liberty', 'osm', 'dark', 'fiord'] as const
export type MapStyleId = typeof MAP_STYLE_IDS[number]

const DARK_STYLES = new Set<MapStyleId>(['dark', 'fiord'])

/** OpenStreetMap's own picture tiles: https://operations.osmfoundation.org/policies/tiles/ */
const OSM_STYLE: StyleSpecification = {
    version: 8,
    sources: {
        osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
}

/** The style to load, and whether it is a dark one (which is not always what the page is). */
export function mapStyleOf(choice: string, darkPage: boolean): { style: string | StyleSpecification, dark: boolean } {
    const known = (MAP_STYLE_IDS as readonly string[]).includes(choice) ? choice as MapStyleId : 'auto'
    const id = known === 'auto' ? (darkPage ? 'dark' : 'white') : known
    const style = id === 'osm' ? OSM_STYLE
        : id === 'white' ? '/map-styles/white.json'
            : `https://tiles.openfreemap.org/styles/${id}`
    return { style, dark: DARK_STYLES.has(id) }
}
