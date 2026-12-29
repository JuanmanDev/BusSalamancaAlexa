/**
 * Reads the feed when nobody is looking, so that the history has no gaps and the arrival model
 * learns all day. It is a guest on someone else's service, the only one that still answers us, and
 * being refused there would leave the riders with nothing. So:
 *
 *   one stop at a time, never two at once, spread over the round instead of in bursts;
 *   a stop someone has just looked at is not asked again: with people on the map it hardly calls;
 *   with no buses anywhere (the night) it looks at one stop now and then until they are back;
 *   a failure makes it wait, twice as long each time; a refusal stops it for hours.
 *
 * Only runs where HISTORY_READER=1 says so (plugins/feed-reader.ts): one server is enough.
 */

/** Between one stop and the next. Twelve stops make a round of 84 s: an arrival is dated to 90 s at most. */
export const STEP_MS = 7_000
/** Somebody else's reading is as good as ours if it is this recent. */
const RECENT_MS = 60_000
const NIGHT_STEP_MS = 5 * 60_000
const FAILED_MS = 60_000
const FAILED_MAX_MS = 60 * 60_000
const REFUSED_MS = 6 * 60 * 60_000
const REFUSED_MAX_MS = 48 * 60 * 60_000

const isRefusal = (error: unknown) => /\b(401|403|429)\b/.test((error as Error)?.message ?? '')

export interface FeedReaderDeps {
    stops: string[]
    /** Reads one stop, lets the server learn from it, and says how many buses it lists. */
    read: (stopId: string) => Promise<number>
    /** When this stop was last read by anyone (ms), 0 if never. */
    lastReadAt: (stopId: string) => number
    now?: () => number
    random?: () => number
    log?: (message: string) => void
}

export class FeedReader {
    private next = 0
    private failures = 0
    private refusals = 0
    /** Readings in a row that listed no bus. */
    private empty = 0
    reads = 0
    pausedUntil = 0
    private readonly deps: FeedReaderDeps

    constructor(deps: FeedReaderDeps) {
        this.deps = deps
    }

    private now() { return this.deps.now?.() ?? Date.now() }

    /** One step: reads at most one stop. Returns how long to wait until the next (ms). */
    async step(): Promise<number> {
        const { stops, log } = this.deps
        const stop = stops[this.next]!
        this.next = (this.next + 1) % stops.length
        if (this.now() - this.deps.lastReadAt(stop) < RECENT_MS) return this.spread(STEP_MS)
        try {
            const buses = await this.deps.read(stop)
            this.reads++
            if (this.failures || this.refusals) log?.('[Reader] The feed answers again')
            this.failures = 0
            this.refusals = 0
            this.pausedUntil = 0
            this.empty = buses ? 0 : this.empty + 1
        } catch (error) {
            const refused = isRefusal(error)
            const wait = refused
                ? Math.min(REFUSED_MS * 2 ** this.refusals++, REFUSED_MAX_MS)
                : Math.min(FAILED_MS * 2 ** this.failures++, FAILED_MAX_MS)
            this.pausedUntil = this.now() + wait
            log?.(`[Reader] ${refused ? 'Refused' : 'Failed'}, no more readings for ${Math.round(wait / 60_000)} min: ${(error as Error).message}`)
            return wait
        }
        // A whole round without a bus: the night.
        return this.spread(this.empty >= stops.length ? NIGHT_STEP_MS : STEP_MS)
    }

    /** Give or take a tenth. */
    private spread(ms: number): number {
        return Math.round(ms * (0.9 + 0.2 * (this.deps.random?.() ?? Math.random())))
    }

    stats() {
        return {
            reads: this.reads,
            pausedUntil: this.pausedUntil > this.now() ? new Date(this.pausedUntil).toISOString() : null,
            night: this.empty >= this.deps.stops.length,
        }
    }
}

let reader: FeedReader | null = null
export function startFeedReader(deps: FeedReaderDeps): void {
    if (reader) return
    const started = reader = new FeedReader(deps)
    const turn = (wait: number) => {
        setTimeout(() => { void started.step().then(turn) }, wait).unref?.()
    }
    turn(30_000) // after the start-up's own work
}

export function feedReaderStats() {
    return reader?.stats() ?? null
}
