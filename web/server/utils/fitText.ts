/** The text at the largest size that fits `width`, cut short if even the smallest does not. */
export function fitText(measure: (value: string, size: number) => number, value: string, width: number, max: number, min: number): { value: string, size: number } {
    for (let size = max; size >= min; size -= 2) {
        if (measure(value, size) <= width) return { value, size }
    }
    let cut = value
    while (cut.length > 1 && measure(`${cut}…`, min) > width) cut = cut.slice(0, -1).trimEnd()
    return { value: `${cut}…`, size: min }
}
