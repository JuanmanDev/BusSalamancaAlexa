import type { BusStop } from '../services/WebApiClient.js';
import { placeHouseNumber, placeTokens, rankStopsByName } from './stopNames.js';

/**
 * Stops on the street of the Echo's address.
 *
 * An Echo Show is a fixed device: it never sends GPS coordinates, so "paradas cercanas" cannot use
 * geolocation there. What it has is the address set in the Alexa app. Instead of sending that
 * address to a geocoding service (a third party would then see where every user lives), it is
 * matched against the stop names, which carry their street ("C/ Gran Vía, 38", "Avda. Mirat, 43").
 * When the street has no stop, only the street name (never the house number) goes to this
 * project's own website, which knows the shape of every street from a copy of OpenStreetMap kept
 * on the server, and answers with the stops nearest to it. No third party sees the address, and
 * it is neither stored nor logged.
 */

/** "C/ Gran Vía, 38" → "gran via"; "Avda. De Los Maristas, 1" → "maristas". */
export function streetCore(text: string): string {
    return placeTokens(text).join(' ');
}

/** The first number after the street name, if any: "Calle Toro 12, 3ºB" → 12. */
export function houseNumber(text: string): number | null {
    return placeHouseNumber(text);
}

export interface StreetStop {
    stop: BusStop;
    /** Difference between house numbers, when both are known: a rough stand-in for distance. */
    numberGap: number | null;
}

/**
 * Stops whose street is the address's street, the closest house number first. Only exact word
 * matches: an address is written, not misheard, and a near miss would name somebody else's street.
 */
export function stopsOnStreet(stops: BusStop[], addressLine: string, limit: number): StreetStop[] {
    if (streetCore(addressLine).length < 3) return [];
    return rankStopsByName(stops, addressLine, limit * 3)
        // Same words and same kind of street: "Calle Mayor" is not "Calle Mayor de Chamberí".
        .filter(r => r.score >= 30)
        .slice(0, limit)
        .map(({ stop, numberGap }) => ({ stop, numberGap }));
}

/** The street of an address line without the house number or the floor: "Calle Toro 12, 3ºB" → "Calle Toro". */
export function streetOnly(addressLine: string): string {
    const line = String(addressLine ?? '').trim();
    return line.split(',')[0]!.replace(/\s+(n[ºo.]?\s*)?\d+.*$/i, '').trim() || line;
}

/** Salamanca city postcodes (37001–37009); Santa Marta, Villamayor… have others. */
export function isSalamancaPostcode(postalCode: string | undefined | null): boolean {
    return /^3700\d$/.test(String(postalCode ?? '').trim());
}
