import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitFrame, frameQuery, isInside, parseFrame, project, simplify, tilesFor, unproject, worldPoint, type MapFrame } from '../server/utils/mapFrame.ts'

const PLAZA_MAYOR = { lat: 40.96498, lng: -5.66404 }
const FRAME: MapFrame = { ...PLAZA_MAYOR, zoom: 15, width: 620, height: 600 }

test('the centre of a frame lands in the middle of the picture', () => {
    const p = project(FRAME, PLAZA_MAYOR.lat, PLAZA_MAYOR.lng)
    assert.ok(Math.abs(p.x - 310) < 1e-6)
    assert.ok(Math.abs(p.y - 300) < 1e-6)
})

test('north is up and east is right', () => {
    const north = project(FRAME, PLAZA_MAYOR.lat + 0.005, PLAZA_MAYOR.lng)
    const east = project(FRAME, PLAZA_MAYOR.lat, PLAZA_MAYOR.lng + 0.005)
    assert.ok(north.y < 300)
    assert.ok(east.x > 310)
})

test('one zoom level doubles distances', () => {
    const a = project(FRAME, 40.97, -5.67)
    const b = project({ ...FRAME, zoom: 16 }, 40.97, -5.67)
    assert.ok(Math.abs((b.x - 310) - 2 * (a.x - 310)) < 1e-6)
    assert.ok(Math.abs((b.y - 300) - 2 * (a.y - 300)) < 1e-6)
})

test('worldPoint and unproject are inverses', () => {
    const p = worldPoint(PLAZA_MAYOR.lat, PLAZA_MAYOR.lng, 15)
    const back = unproject(p, 15)
    assert.ok(Math.abs(back.lat - PLAZA_MAYOR.lat) < 1e-9)
    assert.ok(Math.abs(back.lng - PLAZA_MAYOR.lng) < 1e-9)
})

test('the tiles cover the whole picture with no gaps', () => {
    const tiles = tilesFor(FRAME)
    const covered = (x: number, y: number) => tiles.some(t => x >= t.left && x < t.left + 256 && y >= t.top && y < t.top + 256)
    for (let x = 0; x < FRAME.width; x += 20) {
        for (let y = 0; y < FRAME.height; y += 20) assert.ok(covered(x, y), `gap at ${x},${y}`)
    }
    // Known tile under Plaza Mayor at zoom 15.
    assert.ok(tiles.some(t => t.x === 15868 && t.y === 12289))
})

test('fitFrame keeps every point inside the padding', () => {
    const points = [
        { lat: 40.9842, lng: -5.6876 }, { lat: 40.9552, lng: -5.6418 }, { lat: 40.9701, lng: -5.6635 },
    ]
    const frame = fitFrame(points, 1024, 600, 24)
    for (const p of points) {
        const at = project(frame, p.lat, p.lng)
        assert.ok(at.x >= 24 - 0.5 && at.x <= 1024 - 24 + 0.5, `x ${at.x}`)
        assert.ok(at.y >= 24 - 0.5 && at.y <= 600 - 24 + 0.5, `y ${at.y}`)
    }
    // One level closer would not fit.
    const closer = { ...frame, zoom: frame.zoom + 1 }
    assert.ok(points.some(p => !isInside(closer, project(closer, p.lat, p.lng), -24)))
})

test('parseFrame accepts what frameQuery writes and refuses the rest', () => {
    const query = Object.fromEntries(new URLSearchParams(frameQuery(FRAME)))
    const parsed = parseFrame(query)
    assert.ok('frame' in parsed)
    assert.equal(parsed.frame.zoom, 15)
    assert.equal(parsed.frame.width, 620)

    assert.ok('error' in parseFrame({ ...query, z: '20' }))
    assert.ok('error' in parseFrame({ ...query, w: '5000' }))
    assert.ok('error' in parseFrame({ ...query, lat: '40.4168', lng: '-3.7038' }), 'Madrid is not Salamanca')
    assert.ok('error' in parseFrame({ ...query, z: '15.5' }))
})

test('simplify drops points on a straight line and keeps corners', () => {
    const line = [{ x: 0, y: 0 }, { x: 5, y: 0.1 }, { x: 10, y: 0 }, { x: 10, y: 10 }]
    assert.deepEqual(simplify(line, 0.5), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])
})
