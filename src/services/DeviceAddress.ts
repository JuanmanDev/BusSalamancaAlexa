/**
 * The address the person set for this Echo in the Alexa app (Device Settings API).
 *
 * Needs the `read::alexa:device:all:address` permission. Alexa always sends an apiAccessToken, so
 * having one says nothing about consent: the API answers 403 until the person grants it.
 */

export interface DeviceAddress {
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    postalCode?: string | null;
    countryCode?: string | null;
}

/** Alexa gives the whole answer 8 s; the address must come back well inside that. */
const TIMEOUT_MS = 2500;

export async function fetchDeviceAddress(envelope: any): Promise<DeviceAddress | 'denied' | null> {
    const system = envelope?.context?.System;
    const endpoint: string | undefined = system?.apiEndpoint;
    const token: string | undefined = system?.apiAccessToken;
    const deviceId: string | undefined = system?.device?.deviceId;
    if (!endpoint || !token || !deviceId) return null;

    let response: Response;
    try {
        response = await fetch(`${endpoint.replace(/\/+$/, '')}/v1/devices/${encodeURIComponent(deviceId)}/settings/address`, {
            headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (error) {
        console.warn('[address] request failed:', (error as Error).message);
        return null;
    }
    if (response.status === 403) return 'denied';
    if (response.status === 204 || !response.ok) return null;
    try {
        const body = await response.json() as DeviceAddress;
        return body?.addressLine1 ? body : null;
    } catch {
        return null;
    }
}
