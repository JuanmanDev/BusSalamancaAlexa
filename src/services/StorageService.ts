import type { Database } from 'sqlite3';
import { createRequire } from 'module';

// sqlite3 is a native module. It is loaded when a SQLiteStorage is built, not when this file is
// imported, so the tests and STORAGE=memory runs work where the binary was never compiled.
const require = createRequire(import.meta.url);

/** A device that has the widget installed, joined with the stop its owner saved. */
export interface WidgetDevice {
    deviceId: string;
    userId: string;
    stopNumber?: number;
    /** Hash of the payload last pushed to this device, so unchanged data is not pushed again. */
    lastPushHash?: string;
}

export interface IStorageService {
    getStop(userId: string): Promise<number | undefined>;
    saveStop(userId: string, stopNumber: number): Promise<void>;
    addWidgetDevice(deviceId: string, userId: string, packageId: string): Promise<void>;
    removeWidgetDevice(deviceId: string, packageId: string): Promise<void>;
    getWidgetDevices(): Promise<WidgetDevice[]>;
    setWidgetPushHash(deviceId: string, hash: string): Promise<void>;
}

export class SQLiteStorage implements IStorageService {
    private db: Database;
    private readonly tableName = 'user_stops';
    private readonly widgetTableName = 'widget_devices';

    constructor(dbPath?: string) {
        const path = dbPath || process.env.DATABASE_PATH || 'storage.db';
        const sqlite3 = require('sqlite3') as typeof import('sqlite3');
        this.db = new sqlite3.Database(path, (err) => {
            if (err) {
                console.error('[SQLiteStorage] Could not connect to database', err);
            } else {
                console.log(`[SQLiteStorage] Connected to database at ${path}`);
                this.initialize();
            }
        });
    }

    private initialize() {
        this.db.run(`CREATE TABLE IF NOT EXISTS ${this.tableName} (
            userId TEXT PRIMARY KEY,
            stopNumber INTEGER
        )`);
        this.db.run(`CREATE TABLE IF NOT EXISTS ${this.widgetTableName} (
            deviceId TEXT PRIMARY KEY,
            userId TEXT NOT NULL,
            packageId TEXT NOT NULL,
            installedAt TEXT NOT NULL,
            lastPushHash TEXT
        )`);
    }

    public getStop(userId: string): Promise<number | undefined> {
        return new Promise((resolve, reject) => {
            this.db.get(`SELECT stopNumber FROM ${this.tableName} WHERE userId = ?`, [userId], (err, row: any) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(row ? row.stopNumber : undefined);
                }
            });
        });
    }

    public saveStop(userId: string, stopNumber: number): Promise<void> {
        return new Promise((resolve, reject) => {
            this.db.run(`INSERT OR REPLACE INTO ${this.tableName} (userId, stopNumber) VALUES (?, ?)`, [userId, stopNumber], (err) => {
                if (err) {
                    reject(err);
                } else {
                    resolve();
                }
            });
        });
    }

    // -----------------------------------------------------------------------
    // Widget devices
    //
    // A widget reads from the device data store, it never calls the skill, so the only way to
    // keep it current is for the server to push. That means remembering which devices installed
    // it (Alexa.DataStore.PackageManager.UsagesInstalled) and which removed it.
    // -----------------------------------------------------------------------

    public addWidgetDevice(deviceId: string, userId: string, packageId: string): Promise<void> {
        return new Promise((resolve, reject) => {
            // Re-installing clears lastPushHash so the next tick pushes a full payload.
            this.db.run(
                `INSERT OR REPLACE INTO ${this.widgetTableName} (deviceId, userId, packageId, installedAt, lastPushHash)
                 VALUES (?, ?, ?, ?, NULL)`,
                [deviceId, userId, packageId, new Date().toISOString()],
                (err) => err ? reject(err) : resolve()
            );
        });
    }

    public removeWidgetDevice(deviceId: string, packageId: string): Promise<void> {
        return new Promise((resolve, reject) => {
            this.db.run(
                `DELETE FROM ${this.widgetTableName} WHERE deviceId = ? AND packageId = ?`,
                [deviceId, packageId],
                (err) => err ? reject(err) : resolve()
            );
        });
    }

    /** Every installed device with the stop its owner saved (undefined when they saved none). */
    public getWidgetDevices(): Promise<WidgetDevice[]> {
        return new Promise((resolve, reject) => {
            this.db.all(
                `SELECT w.deviceId, w.userId, w.lastPushHash, s.stopNumber
                 FROM ${this.widgetTableName} w
                 LEFT JOIN ${this.tableName} s ON s.userId = w.userId`,
                [],
                (err, rows: any[]) => {
                    if (err) return reject(err);
                    resolve(rows.map(r => ({
                        deviceId: r.deviceId,
                        userId: r.userId,
                        stopNumber: r.stopNumber ?? undefined,
                        lastPushHash: r.lastPushHash ?? undefined,
                    })));
                }
            );
        });
    }

    public setWidgetPushHash(deviceId: string, hash: string): Promise<void> {
        return new Promise((resolve, reject) => {
            this.db.run(
                `UPDATE ${this.widgetTableName} SET lastPushHash = ? WHERE deviceId = ?`,
                [hash, deviceId],
                (err) => err ? reject(err) : resolve()
            );
        });
    }
}

/**
 * Keeps everything in memory: for the tests, and for a local run without the sqlite3 binary
 * (STORAGE=memory). Saved stops are lost on restart, so never use it in production.
 */
export class MemoryStorage implements IStorageService {
    private readonly stops = new Map<string, number>();
    private readonly devices = new Map<string, { userId: string; packageId: string; lastPushHash?: string }>();

    async getStop(userId: string): Promise<number | undefined> {
        return this.stops.get(userId);
    }

    async saveStop(userId: string, stopNumber: number): Promise<void> {
        this.stops.set(userId, stopNumber);
    }

    async addWidgetDevice(deviceId: string, userId: string, packageId: string): Promise<void> {
        this.devices.set(deviceId, { userId, packageId });
    }

    async removeWidgetDevice(deviceId: string, packageId: string): Promise<void> {
        if (this.devices.get(deviceId)?.packageId === packageId) this.devices.delete(deviceId);
    }

    async getWidgetDevices(): Promise<WidgetDevice[]> {
        return [...this.devices].map(([deviceId, d]) => ({
            deviceId,
            userId: d.userId,
            stopNumber: this.stops.get(d.userId),
            lastPushHash: d.lastPushHash,
        }));
    }

    async setWidgetPushHash(deviceId: string, hash: string): Promise<void> {
        const device = this.devices.get(deviceId);
        if (device) device.lastPushHash = hash;
    }
}

/** SQLite unless STORAGE=memory (local runs without the native sqlite3 binary). */
export function createStorage(): IStorageService {
    if (process.env.STORAGE === 'memory') {
        console.warn('[storage] STORAGE=memory: saved stops live in memory and are lost on restart. Local use only.');
        return new MemoryStorage();
    }
    return new SQLiteStorage();
}
