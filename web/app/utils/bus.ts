/**
 * Colour of a line's badge: the hue of the line on the map, dark enough for its white number to
 * be read (4.5:1).
 */
const LINE_COLORS = [
    'bg-blue-600',
    'bg-purple-600',
    'bg-green-700',
    'bg-orange-700',
    'bg-pink-700',
    'bg-teal-700',
]

/** Colour of a line on the map. The Alexa skill keeps the same list (src/utils/MapAPL.ts). */

const LINE_COLORS_HEX = [
    '#3B82F6', // blue-500
    '#A855F7', // purple-500
    '#22C55E', // green-500
    '#F97316', // orange-500
    '#EC4899', // pink-500
    '#14B8A6', // teal-500
]

/**
 * Get the color class for a bus line based on its ID.
 * Cycles through a predefined palette.
 */
export function getLineColor(lineId: string): string {
    const index = parseInt(lineId || '0') % LINE_COLORS.length
    return LINE_COLORS[index] ?? LINE_COLORS[0]!
}

/**
 * Get hex color for a bus line based on its ID.
 */
export function getLineColorHex(lineId: string): string {
    const index = parseInt(lineId || '0') % LINE_COLORS_HEX.length
    return LINE_COLORS_HEX[index] ?? LINE_COLORS_HEX[0]!
}
