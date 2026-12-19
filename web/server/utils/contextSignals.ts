/**
 * Things that change how late a bus runs beyond what its own history shows: traffic saturation,
 * events (a match, a concert, fairs), incidents or roadworks.
 *
 * One source is wired in: the City of Salamanca's street closures (open data, no key), in
 * trafficClosures.ts. A line whose route runs along a closure active today is said as "approx."
 * and the closure is named; no minute is moved, because the dataset does not say by how much.
 *
 * No source of traffic saturation or of events (a match, a concert) usable without a new API key
 * or a paid service was found, and a made-up "busy today" would be worse than nothing: every rider
 * would read it as fact. How late a line runs today is measured instead, by the arrival model's
 * "today" signal, from the arrivals this app observes.
 *
 * To add a source: implement ContextSignalProvider and register it. Each signal must name its
 * source. Moving minutes with it needs a measured effect (for instance a correction learned per
 * signal, the way the model learns per kind of day), not a guess.
 */

export interface ContextSignal {
    kind: 'saturation' | 'event' | 'incident' | 'roadworks' | 'road-closure'
    /** Where it applies; unset means the whole network. */
    lineIds?: string[]
    stopIds?: string[]
    /** ms since epoch */
    from: number
    to: number
    /** Who says so (URL or publisher), shown to whoever asks why. */
    source: string
    description: string
}

export interface ContextSignalProvider {
    id: string
    signals(query: { lineId: string, stopId: string, at: number }): ContextSignal[] | Promise<ContextSignal[]>
}

const providers: ContextSignalProvider[] = []

export function registerContextSignalProvider(provider: ContextSignalProvider): void {
    if (!providers.some(p => p.id === provider.id)) providers.push(provider)
}

export function contextSignalProviders(): readonly ContextSignalProvider[] {
    return providers
}

export async function contextSignalsFor(query: { lineId: string, stopId: string, at: number }): Promise<ContextSignal[]> {
    const all = await Promise.all(providers.map(async p => {
        try { return await p.signals(query) } catch { return [] }
    }))
    return all.flat()
}
