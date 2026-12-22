import type { BusStop } from '../services/WebApiClient.js';
import { rankStopsByName } from './stopNames.js';

/** Accent- and case-insensitive matching, so "zurguen" finds "ZURGUÉN". */
export function normalise(text: string): string {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/**
 * Stops on the street that was said, or the stop with that number. Abbreviations do not matter
 * ("camino de Miranda" finds "C/mno. Miranda, 55"), nor do articles, the kind of street or a
 * leading "parada de la calle"; a house number puts the stop nearest to it first.
 */
export function searchStops(stops: BusStop[], query: string, limit: number): BusStop[] {
    const raw = query.trim();
    if (!raw) return [];
    const byNumber = stops.filter(s => String(s.id) === raw);
    if (byNumber.length) return byNumber.slice(0, limit);
    return rankStopsByName(stops, raw, limit).map(r => r.stop);
}

/** Distance in metres between two WGS84 points. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface NearbyStop {
    stop: BusStop;
    meters: number;
}

/** Closest stops that have coordinates, nearest first, inside maxMeters. */
export function nearbyStops(
    stops: BusStop[],
    latitude: number,
    longitude: number,
    limit: number,
    maxMeters: number,
): NearbyStop[] {
    return stops
        .filter(s => typeof s.latitude === 'number' && typeof s.longitude === 'number')
        .map(stop => ({ stop, meters: distanceMeters(latitude, longitude, stop.latitude as number, stop.longitude as number) }))
        .filter(s => s.meters <= maxMeters)
        .sort((a, b) => a.meters - b.meters)
        .slice(0, limit);
}

/** "a 80 metros" or "a 1,2 kilómetros", short enough to say. */
export function distancePhrase(meters: number): string {
    if (meters < 950) {
        const rounded = Math.max(10, Math.round(meters / 10) * 10);
        return `a ${rounded} metros`;
    }
    const km = meters / 1000;
    const text = (km < 10 ? km.toFixed(1) : String(Math.round(km))).replace('.', ',');
    return `a ${text} kilómetros`;
}
