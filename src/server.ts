import { createApp } from './app.js';
import { sharedWebApi } from './services/ArrivalsService.js';
import { DataStoreService } from './services/DataStoreService.js';
import { createStorage } from './services/StorageService.js';
import { WidgetRefresher } from './services/WidgetRefresher.js';

// One storage for the skill, the Action API and the widget loop (they used to open two connections).
const storageService = createStorage();
const app = createApp(storageService);

const verifySignature = process.env.VERIFY_SIGNATURE !== 'false';

// The Echo Show widget renders from the device's own data store, so keeping it current is a
// server-side push loop rather than anything the device asks for.
const widgetRefresher = new WidgetRefresher(storageService, new DataStoreService());

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
    console.log(`Listening on port ${port} (signature verification: ${verifySignature ? 'on' : 'OFF'})`);
    widgetRefresher.start();
    // Warm the stop and line catalogue so the first spoken answer does not wait for it.
    void Promise.allSettled([sharedWebApi.getStops(), sharedWebApi.getLines()]);
});

// Graceful shutdown for Docker (SIGTERM) so in-flight Alexa requests finish.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
        console.log(`[server] ${signal} received, shutting down…`);
        widgetRefresher.stop();
        server.close(() => {
            storageService.close?.();
            process.exit(0);
        });
        setTimeout(() => {
            storageService.close?.();
            process.exit(0);
        }, 5000).unref();
    });
}
