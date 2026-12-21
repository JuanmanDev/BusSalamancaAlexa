import type { BusStop } from '../services/WebApiClient.js';
import { normalise } from './stopSearch.js';

/**
 * Stops on the street of the Echo's address.
 *
 * An Echo Show is a fixed device: it never sends GPS coordinates, so "paradas cercanas" cannot use
 * geolocation there. What it has is the address set in the Alexa app. Instead of sending that
 * address to a geocoding service (a third party would then see where every user lives), it is
 * matched against the stop names, which carry their street ("C/ Gran Vía, 38", "Avda. Mirat, 43").
 * The address never leaves this server and is not stored.
 */

/** Street types and abbreviations as they appear in addresses and in the stop catalogue. */
const STREET_TYPES = new Set([
    'c', 'cl', 'calle', 'avda', 'av', 'avd', 'avenida', 'p', 'po', 'pso', 'paseo', 'pza', 'pl', 'plaza',
    'cmno', 'camino', 'ctra', 'carretera', 'rda', 'ronda', 'glta', 'glorieta', 'trav', 'travesia',
    'cuesta', 'callejon', 'pasaje', 'urb', 'urbanizacion',
]);
const FILLERS = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'n', 'no', 'num', 'sn', 's']);

function words(text: string): string[] {
    return normalise(text)
        .replace(/[^a-z0-9ñ]+/g, ' ')
        .split(' ')
        .filter(Boolean);
}

/** "C/ Gran Vía, 38" → "gran via"; "Avda. De Los Maristas, 1" → "maristas". */
export function streetCore(text: string): string {
    const all = words(text.split(',')[0] ?? text);
    let i = 0;
    while (i < all.length && STREET_TYPES.has(all[i]!)) i++;
    return all.slice(i).filter(w => !FILLERS.has(w) && !/^\d+$/.test(w)).join(' ');
}

/** The first number after the street name, if any: "Calle Toro 12, 3ºB" → 12. */
export function houseNumber(text: string): number | null {
    const match = normalise(text).match(/(?:,|\s)\s*(?:n[ºo.]?\s*)?(\d{1,4})\b/);
    return match ? Number(match[1]) : null;
}

export interface StreetStop {
    stop: BusStop;
    /** Difference between house numbers, when both are known: a rough stand-in for distance. */
    numberGap: number | null;
}

/** Stops whose street is the address's street, the closest house number first. */
export function stopsOnStreet(stops: BusStop[], addressLine: string, limit: number): StreetStop[] {
    const street = streetCore(addressLine);
    if (street.length < 3) return [];
    const number = houseNumber(addressLine);
    return stops
        .map(stop => ({ stop, core: streetCore(stop.name) }))
        .filter(({ core }) => core.length >= 3 && (core === street || core.includes(street) || street.includes(core)))
        .map(({ stop }) => {
            const stopNumber = houseNumber(stop.name);
            return { stop, numberGap: number !== null && stopNumber !== null ? Math.abs(number - stopNumber) : null };
        })
        .sort((a, b) => (a.numberGap ?? Infinity) - (b.numberGap ?? Infinity))
        .slice(0, limit);
}

/** Salamanca city postcodes (37001–37009); Santa Marta, Villamayor… have others. */
export function isSalamancaPostcode(postalCode: string | undefined | null): boolean {
    return /^3700\d$/.test(String(postalCode ?? '').trim());
}
