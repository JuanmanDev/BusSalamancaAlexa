// public/notificationWorker.js
// We use a plain JS worker to avoid compilation issues, placed in public folder so it's statically served.
// Polls the arrivals of the tracked stops and tells the page how far each tracked bus is. The page
// turns that into the system notification (useArrivalNotification.ts).

let intervalId = null;
const trackedItems = new Map(); // key: alert id, value: { id, lineId, stopId, destination, targetTime, vehicleRef, status }

self.onmessage = function (e) {
    const { type, payload } = e.data;

    switch (type) {
        case 'ADD_TRACKING': {
            const id = payload.id;
            trackedItems.set(id, payload);
            startTimerIfNeeded();
            // Immediate check on add
            checkArrivals();
            break;
        }
        case 'REMOVE_TRACKING': {
            const id = payload.id;
            trackedItems.delete(id);
            if (trackedItems.size === 0) {
                stopTimer();
            }
            break;
        }
        case 'CHECK_NOW': {
            // The page came back to the foreground: timers were throttled or frozen meanwhile.
            checkArrivals();
            break;
        }
        case 'STOP_ALL': {
            trackedItems.clear();
            stopTimer();
            break;
        }
    }
};

function startTimerIfNeeded() {
    if (intervalId === null && trackedItems.size > 0) {
        // Run every 10 seconds
        intervalId = setInterval(checkArrivals, 10000);
    }
}

function stopTimer() {
    if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
    }
}

/**
 * The tracked bus among this line's arrivals: by vehicle when the feed names vehicles, else the
 * nearest SIRI time. A named vehicle that is no longer listed is gone (arrived, unless it was
 * unconfirmed): falling back to time would latch onto the next bus of the line (10–15 min behind,
 * inside the drift window), and the alert would start counting down again.
 */
function findBus(item, lineArrivals) {
    if (item.vehicleRef && lineArrivals.some(a => a.vehicleRef)) {
        return lineArrivals.find(a => a.vehicleRef === item.vehicleRef) || null;
    }

    let bestMatch = null;
    let minDiff = Infinity;
    for (const arr of lineArrivals) {
        const arrTime = new Date(arr.expectedArrivalTime).getTime();
        const diff = Math.abs(arrTime - item.targetTime);
        if (diff < minDiff) {
            minDiff = diff;
            bestMatch = arr;
        }
    }
    // Use 20 minutes (1200000 ms) as maximum drift threshold to avoid latching onto the next bus.
    return bestMatch && minDiff < 1200000 ? bestMatch : null;
}

// A bus last listed as doubtful or lost was never seen arriving: its alert ends without saying so.
function gone(id, item) {
    self.postMessage({
        type: isUnconfirmed(item.status) ? 'NOTIFICATION_ENDED' : 'NOTIFICATION_ARRIVED',
        payload: { id, lineId: item.lineId, stopId: item.stopId }
    });
    trackedItems.delete(id);
}

function isUnconfirmed(status) {
    return status === 'doubtful' || status === 'lost';
}

async function checkArrivals() {
    if (trackedItems.size === 0) return;

    // Group items by stopId so we only do 1 fetch per stop
    const stopsToTrack = new Set();
    for (const [_, item] of trackedItems) {
        stopsToTrack.add(item.stopId);
    }

    try {
        for (const stopId of stopsToTrack) {
            const url = new URL(`/api/bus/stop/${stopId}/arrivals`, self.location.origin);
            const response = await fetch(url.toString(), { cache: 'no-store' });

            if (!response.ok) continue;

            const arrivals = await response.json();
            if (!Array.isArray(arrivals)) continue;

            // Check all tracked lines for this stop
            for (const [id, item] of trackedItems.entries()) {
                if (item.stopId !== stopId) continue;

                const lineArrivals = arrivals.filter(a => a.lineId === item.lineId);
                const bus = lineArrivals.length > 0 ? findBus(item, lineArrivals) : null;

                if (!bus) {
                    // Bus disappeared or is too far
                    gone(id, item);
                    continue;
                }

                // Minutes from the server's prediction, the time the arrivals list on screen
                // counts down to; SIRI's own time is what identifies the bus between polls.
                const siriAt = new Date(bus.expectedArrivalTime).getTime();
                const predicted = bus.prediction && bus.prediction.arrivalTime
                    ? new Date(bus.prediction.arrivalTime).getTime()
                    : NaN;
                const arrivalAt = Number.isFinite(predicted) ? predicted : siriAt;
                item.status = isUnconfirmed(bus.status) ? bus.status : 'ok';
                const unconfirmed = item.status !== 'ok';
                // Never "now" for a bus we cannot confirm.
                const mins = Math.max(unconfirmed ? 1 : 0, Math.round((arrivalAt - Date.now()) / 60000));

                // Keep target time fresh in case the bus delays incrementally
                item.targetTime = siriAt;
                if (bus.vehicleRef && !item.vehicleRef) item.vehicleRef = bus.vehicleRef;

                self.postMessage({
                    type: 'NOTIFICATION_UPDATE',
                    payload: {
                        id,
                        lineId: item.lineId,
                        stopId: item.stopId,
                        destination: bus.destination || item.destination,
                        minutesRemaining: mins,
                        isEstimate: unconfirmed || bus.isEstimate || false,
                        status: item.status,
                        approximate: !!bus.approximate,
                        active: true,
                        expected: bus.expectedArrivalTime,
                        arrivalAt: new Date(arrivalAt).toISOString(),
                        targetTime: item.targetTime
                    }
                });
            }
        }

        if (trackedItems.size === 0) {
            stopTimer();
        }

    } catch (e) {
        console.error('Worker fetch error:', e);
    }
}
