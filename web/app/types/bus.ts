/**
 * Types for Bus Salamanca SIRI data
 */

import type { RouteConfidence } from '~/types/routing'

export interface BusLine {
    id: string
    name: string
    destination?: string
    directions?: {
        id: string
        name: string
        stops: { id: string; order: number }[]
    }[]
}

export interface BusStop {
    id: string
    name: string
    latitude?: number
    longitude?: number
    lines?: string[]
}

export interface BusArrival {
    lineId: string
    lineName: string
    destination: string
    expectedArrivalTime: Date
    aimedArrivalTime?: Date
    minutesRemaining: number
    vehicleRef?: string
    location?: {
        latitude: number
        longitude: number
    }
    isEstimate?: boolean
}

export interface BusVehicle {
    id: string
    lineId: string
    lineName?: string
    latitude: number
    longitude: number
    bearing?: number
    speed?: number
    delay?: number
    destination?: string
    timestamp?: number
    /** Placed by how long its line usually takes, not by a recent GPS position. */
    isEstimate?: boolean
    /** Between which stops of its line it is, and how much of the way it has done (0–1). */
    trip?: { direction: string, from: string, to: string, done: number }
}

export interface FavoriteItem {
    type: 'stop' | 'line'
    id: string
    name: string
    addedAt: number
}

export interface RecentItem {
    type: 'stop' | 'line'
    id: string
    name: string
    visitedAt: number
}

/** A line that covers a bus leg on its own. */
export interface RouteLine {
    id: string
    /** Stops from boarding to getting off. */
    stops: number
    /** When its next bus is due at the boarding stop (ms), when that is known. */
    nextAt?: number
}

export interface RouteSegment {
    type: 'walk' | 'bus' | 'wait'
    from: { id: string; name: string; location: { lat: number; lng: number } }
    to: { id: string; name: string; location: { lat: number; lng: number } }
    duration: number // Minutes
    distance: number // Meters
    lineId?: string
    /** Bus legs: every line that does this leg, the one planned (`lineId`) first. */
    lines?: RouteLine[]
    /** Minutes waiting for the bus before this leg. */
    wait?: number
    instructions: string
    geometry?: { lat: number; lng: number }[]
}

export interface RouteOption {
    id: string
    segments: RouteSegment[]
    totalDuration: number // Minutes
    walkingDistance: number // Meters
    transfers: number
    departureTime: Date
    arrivalTime: Date
    tags: string[]
    confidence?: RouteConfidence
    historicalBasis?: number
}

/** A street closed to traffic today, as /api/bus/closures gives it. */
export interface RoadClosureArea {
  id: string
  street: string
  /** First and last day, YYYY-MM-DD. */
  from: string
  until: string
  /** The bus lines that run along it. */
  lines: string[]
  stopIds: string[]
  /** Its pieces, as [lng, lat]. */
  parts: [number, number][][]
}
