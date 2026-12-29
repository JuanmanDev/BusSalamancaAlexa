const KEY = 'bus-salamanca-bus-opened'
const EVERY = 10
/** Without storage (blocked, or full) it counts for this visit. */
let opened = 0

/**
 * Counts one more look at a bus on the map, and says whether this one carries the note about how
 * late positions come: the first, and one in ten after it.
 */
export function busNoteDue(storage: Pick<Storage, 'getItem' | 'setItem'> | null = browserStorage()): boolean {
  try {
    const stored = Number(storage?.getItem(KEY))
    if (Number.isInteger(stored) && stored > opened) opened = stored
  } catch { /* counted in memory */ }
  const due = opened % EVERY === 0
  opened++
  try {
    storage?.setItem(KEY, String(opened))
  } catch { /* counted in memory */ }
  return due
}

/** Even naming localStorage throws where cookies are blocked. */
function browserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
