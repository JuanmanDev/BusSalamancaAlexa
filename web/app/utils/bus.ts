/**
 * Color palette for bus lines
 */
const LINE_COLORS = [
    'bg-blue-500',
    'bg-purple-500',
    'bg-green-500',
    'bg-orange-500',
    'bg-pink-500',
    'bg-teal-500',
]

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
