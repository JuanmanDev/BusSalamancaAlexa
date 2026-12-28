import { Marker } from 'maplibre-gl'
import type { Map as MlMap } from 'maplibre-gl'
import type { BusVehicle } from '~/types/bus'
import { getLineColorHex } from '~/utils/bus'
import { drawArrowIcon, drawLabelIcon, drawVehicleIcon, VEHICLE_SIZE } from '~/utils/mapLayers'

/**
 * The chosen bus, with its arrow and its label, as an element over the map instead of a layer.
 * MapLibre places a layer's icons anew every 300 ms at most, so a bus the map moves with hopped
 * along a street that slid. A marker is placed in the same frame as the camera.
 */
export interface ChosenBus {
    show(vehicle: BusVehicle, label: string): void
    moveTo(lng: number, lat: number): void
    hide(): void
}

function pictureOf({ image, ratio }: { image: { width: number, height: number, data: Uint8Array }, ratio: number }, top?: number) {
    const el = document.createElement('canvas')
    el.width = image.width
    el.height = image.height
    el.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
    const width = image.width / ratio
    const height = image.height / ratio
    Object.assign(el.style, {
        position: 'absolute', maxWidth: 'none', width: `${width}px`, height: `${height}px`,
        left: `${-width / 2}px`, top: `${top ?? -height / 2}px`,
    })
    return el
}

/** The size the layer gives a highlighted bus at this zoom. */
function sizeAt(zoom: number) {
    const first = VEHICLE_SIZE[0]!
    if (zoom <= first[0]) return first[2]
    for (let i = 1; i < VEHICLE_SIZE.length; i++) {
        const [z0, , s0] = VEHICLE_SIZE[i - 1]!
        const [z1, , s1] = VEHICLE_SIZE[i]!
        if (zoom < z1) return s0 + (s1 - s0) * (zoom - z0) / (z1 - z0)
    }
    return VEHICLE_SIZE.at(-1)![2]
}

export function createChosenBus(map: MlMap): ChosenBus {
    const el = document.createElement('div')
    el.dataset.chosenBus = ''
    el.setAttribute('aria-hidden', 'true')
    // Taps go through to the map, which still has the bus in its layer.
    Object.assign(el.style, { width: '0', height: '0', pointerEvents: 'none' })
    const body = document.createElement('div')
    el.append(body)
    const marker = new Marker({ element: el, anchor: 'top-left', subpixelPositioning: true })

    let shown = false
    let drawn = ''
    let bearing = 0
    let arrow: HTMLCanvasElement | null = null

    function fit() {
        body.style.transform = `scale(${sizeAt(map.getZoom())})`
        if (arrow) arrow.style.transform = `rotate(${bearing - map.getBearing()}deg)`
    }

    return {
        show(vehicle, label) {
            bearing = vehicle.bearing ?? 0
            const key = [vehicle.id, vehicle.lineId, label, !!bearing, !!vehicle.isEstimate].join('|')
            if (key !== drawn) {
                drawn = key
                el.dataset.chosenBus = vehicle.id
                el.dataset.label = label
                const halo = document.createElement('div')
                Object.assign(halo.style, {
                    position: 'absolute', width: '56px', height: '56px', left: '-28px', top: '-28px', borderRadius: '50%',
                    opacity: '0.35', background: `radial-gradient(closest-side, ${getLineColorHex(vehicle.lineId)} 50%, transparent)`,
                })
                // The server sends 0 when it does not know which way the bus is heading (north is 360).
                arrow = bearing ? pictureOf(drawArrowIcon(vehicle.lineId)) : null
                body.replaceChildren(halo, ...(arrow ? [arrow] : []), pictureOf(drawVehicleIcon(vehicle.lineId, vehicle.isEstimate)))
                el.replaceChildren(body, pictureOf(drawLabelIcon(label), 46))
            }
            fit()
        },
        moveTo(lng, lat) {
            marker.setLngLat([lng, lat])
            if (shown) return
            shown = true
            marker.addTo(map)
            map.on('move', fit)
        },
        hide() {
            if (!shown) return
            shown = false
            map.off('move', fit)
            marker.remove()
        },
    }
}
