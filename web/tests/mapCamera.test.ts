import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampPadding, computeCamera, screenPosition, type Camera, type Insets, type LngLatPoint } from '../app/utils/mapCamera.ts'

// Stops of a long line across Salamanca (north-west to south-east) and a stop pair 60 m apart.
const LINE: LngLatPoint[] = [
    { lng: -5.6876, lat: 40.9842 }, { lng: -5.6743, lat: 40.9768 }, { lng: -5.6635, lat: 40.9701 },
    { lng: -5.6559, lat: 40.9641 }, { lng: -5.6418, lat: 40.9552 },
]
const NEARBY: LngLatPoint[] = [
    { lng: -5.66253, lat: 40.96973 }, { lng: -5.66191, lat: 40.96988 }, { lng: -5.66322, lat: 40.97035 },
]

/** Every point inside the window rectangle (minus the margin), within a pixel. */
function assertInsideWindow(camera: Camera, points: LngLatPoint[], width: number, height: number, window: Insets, margin: number) {
    const left = window.left + margin - 1
    const right = width - window.right - margin + 1
    const top = window.top + margin - 1
    const bottom = height - window.bottom - margin + 1
    for (const p of points) {
        const s = screenPosition(p, camera, width, height)
        assert.ok(s.x >= left && s.x <= right && s.y >= top && s.y <= bottom,
            `point ${p.lng},${p.lat} at ${s.x.toFixed(1)},${s.y.toFixed(1)} outside [${left},${right}]x[${top},${bottom}]`)
    }
}

/** The fit is tight: the points touch the window on at least one axis (otherwise the zoom is too low). */
function assertTight(camera: Camera, points: LngLatPoint[], width: number, height: number, window: Insets, margin: number) {
    const xs = points.map(p => screenPosition(p, camera, width, height).x)
    const ys = points.map(p => screenPosition(p, camera, width, height).y)
    const spanX = Math.max(...xs) - Math.min(...xs)
    const spanY = Math.max(...ys) - Math.min(...ys)
    const availW = width - window.left - window.right - 2 * margin
    const availH = height - window.top - window.bottom - 2 * margin
    assert.ok(Math.abs(spanX - availW) < 1.5 || Math.abs(spanY - availH) < 1.5,
        `not tight: span ${spanX.toFixed(1)}x${spanY.toFixed(1)} in ${availW}x${availH}`)
}

test('mobile, fullscreen: a whole line fills the screen', () => {
    const window = { top: 0, right: 0, bottom: 0, left: 0 }
    const camera = computeCamera({ points: LINE, width: 390, height: 844, window, margin: 10 })!
    assertInsideWindow(camera, LINE, 390, 844, window, 10)
    assertTight(camera, LINE, 390, 844, window, 10)
})

test('mobile, stop page: the window is the top half under the header', () => {
    const window = { top: 64, right: 0, bottom: 844 - 64 - 422, left: 0 }
    const camera = computeCamera({ points: LINE, width: 390, height: 844, window, margin: 20 })!
    assertInsideWindow(camera, LINE, 390, 844, window, 20)
    assertTight(camera, LINE, 390, 844, window, 20)
    assert.deepEqual(camera.padding, { top: 84, right: 20, bottom: 378, left: 20 })
})

test('desktop: window on the left of a 450 px side panel', () => {
    const window = { top: 64, right: 450, bottom: 0, left: 0 }
    const camera = computeCamera({ points: NEARBY, width: 1440, height: 900, window, margin: 20, maxZoom: 20 })!
    assertInsideWindow(camera, NEARBY, 1440, 900, window, 20)
    assertTight(camera, NEARBY, 1440, 900, window, 20)
})

test('the result does not depend on where the map was before (pure function)', () => {
    const request = { points: LINE, width: 390, height: 844, window: { top: 64, right: 0, bottom: 300, left: 0 }, margin: 20 }
    const a = computeCamera(request)!
    computeCamera({ ...request, window: { top: 0, right: 0, bottom: 0, left: 0 } })
    const b = computeCamera(request)!
    assert.deepEqual(a, b)
})

test('a single stop is centred in the window at the requested zoom', () => {
    const stop = NEARBY[0]!
    const window = { top: 64, right: 0, bottom: 400, left: 0 }
    const camera = computeCamera({ points: [stop], width: 390, height: 844, window, margin: 20, zoom: 16 })!
    assert.equal(camera.zoom, 16)
    const s = screenPosition(stop, camera, 390, 844)
    assert.ok(Math.abs(s.x - 195) < 0.5)
    assert.ok(Math.abs(s.y - (64 + (844 - 64 - 400) / 2)) < 0.5)
})

test('points closer than the max zoom can show are capped, not zoomed to the street', () => {
    const camera = computeCamera({
        points: [NEARBY[0]!, { lng: NEARBY[0]!.lng + 0.00002, lat: NEARBY[0]!.lat }],
        width: 390, height: 844, window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: 20, maxZoom: 17,
    })!
    assert.equal(camera.zoom, 17)
})

test('container measured 0 → no camera (the caller keeps the request for later)', () => {
    assert.equal(computeCamera({ points: LINE, width: 0, height: 844, window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: 20 }), null)
    assert.equal(computeCamera({ points: LINE, width: 390, height: 0, window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: 20 }), null)
})

test('invalid points are ignored; none valid → no camera', () => {
    const camera = computeCamera({ points: [...LINE, { lng: Number.NaN, lat: 1 }, { lng: 0, lat: 0 }], width: 390, height: 844, window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: 10 })!
    assertInsideWindow(camera, LINE, 390, 844, { top: 0, right: 0, bottom: 0, left: 0 }, 10)
    assert.equal(computeCamera({ points: [{ lng: 0, lat: 0 }], width: 390, height: 844, window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: 10 }), null)
})

test('window partly below the fold: zoom fits the whole window, padding stays valid', () => {
    const window = { top: 500, right: 0, bottom: 844 - 500 - 400, left: 0 } // 400 px tall, 56 px of it hidden
    const camera = computeCamera({ points: LINE, width: 390, height: 844, window, margin: 20 })!
    const visible = computeCamera({ points: LINE, width: 390, height: 844, window: { top: 64, right: 0, bottom: 844 - 64 - 400, left: 0 }, margin: 20 })!
    assert.ok(Math.abs(camera.zoom - visible.zoom) < 1e-9, 'same zoom as the same window fully visible')
    for (const v of Object.values(camera.padding)) assert.ok(v >= 0)
    assert.ok(camera.padding.top + camera.padding.bottom < 844)
})

test('window entirely off screen: padding is still accepted by MapLibre', () => {
    const window = { top: 1200, right: 0, bottom: -1200 - 400 + 844, left: 0 }
    const camera = computeCamera({ points: LINE, width: 390, height: 844, window, margin: 20 })!
    for (const v of Object.values(camera.padding)) assert.ok(v >= 0 && Number.isFinite(v))
    assert.ok(camera.padding.top + camera.padding.bottom <= 843)
})

test('padding wider than the map shrinks proportionally instead of dropping to zero', () => {
    const p = clampPadding({ top: 0, right: 300, bottom: 0, left: 300 }, 20, 390, 844)
    assert.ok(p.left > 0 && p.right > 0 && p.left + p.right <= 389)
    assert.equal(p.left, p.right)
})

test('rotated map: every point still inside the window', () => {
    const window = { top: 64, right: 0, bottom: 300, left: 0 }
    for (const bearing of [30, -45, 90, 180]) {
        const camera = computeCamera({ points: LINE, width: 390, height: 844, window, margin: 20, bearing })!
        assertInsideWindow(camera, LINE, 390, 844, window, 20)
        assertTight(camera, LINE, 390, 844, window, 20)
    }
})
