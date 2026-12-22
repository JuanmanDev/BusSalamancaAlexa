type SqliteParam = string | number | bigint | Uint8Array | null;

interface SyncStatement {
    get(...params: SqliteParam[]): Record<string, unknown> | null | undefined;
    all(...params: SqliteParam[]): Record<string, unknown>[];
    run(...params: SqliteParam[]): unknown;
}

interface SyncDatabase {
    exec(sql: string): void;
    prepare(sql: string): SyncStatement;
    close(): void;
}

/**
 * Uses Bun's built-in `bun:sqlite` when running under Bun (including AOT standalone binaries)
 * and Node's built-in `node:sqlite` (`DatabaseSync`, Node 22.5+/24) otherwise — zero native addons.
 */
async function openDatabase(dbPath: string): Promise<SyncDatabase> {
    if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
        const { Database } = await import('bun:sqlite');
        return new Database(dbPath) as unknown as SyncDatabase;
    }
    const { DatabaseSync } = await import('node:sqlite');
    return new DatabaseSync(dbPath) as unknown as SyncDatabase;
}

/** A device that has the widget installed, joined with the stop its owner saved. */
export interface WidgetDevice {
    deviceId: string;
    userId: string;
    stopNumber?: number;
    /** Hash of the payload last pushed to this device, so unchanged data is not pushed again. */
    lastPushHash?: string;
}

/** How many favourite stops one person can keep. More than this is too long to say. */
const MAX_FAVORITES = 5;

export interface IStorageService {
    getStop(userId: string): Promise<number | undefined>;
    /** Newest first. The single saved stop counts even if it was stored before favourites existed. */
    getFavorites(userId: string): Promise<number[]>;
    saveStop(userId: string, stopNumber: number): Promise<void>;
    addWidgetDevice(deviceId: string, userId: string, packageId: string): Promise<void>;
    removeWidgetDevice(deviceId: string, packageId: string): Promise<void>;
    getWidgetDevices(): Promise<WidgetDevice[]>;
    setWidgetPushHash(deviceId: string, hash: string): Promise<void>;
    close?(): void;
}

export class SQLiteStorage implements IStorageService {
    private readonly dbReady: Promise<SyncDatabase>;
    private db?: SyncDatabase;
    private closed = false;
    private readonly tableName = 'user_stops';
    private readonly favoritesTableName = 'user_favorites';
    private readonly widgetTableName = 'widget_devices';

    constructor(dbPath?: string) {
        const path = dbPath || process.env.DATABASE_PATH || 'storage.db';
        this.dbReady = this.connect(path);
        // Avoid unhandledRejection if a caller never awaits a query after a failed open;
        // individual methods still await dbReady and reject with the original error.
        this.dbReady.catch(() => {});
    }

    private async connect(path: string): Promise<SyncDatabase> {
        try {
            const db = await openDatabase(path);
            if (this.closed) {
                db.close();
                throw new Error('SQLiteStorage was closed before connection completed');
            }
            this.initialize(db);
            this.db = db;
            console.log(`[SQLiteStorage] Connected to database at ${path}`);
            return db;
        } catch (err) {
            console.error('[SQLiteStorage] Could not connect to database', err);
            throw err;
        }
    }

    private initialize(db: SyncDatabase): void {
        db.exec(`CREATE TABLE IF NOT EXISTS ${this.tableName} (
            userId TEXT PRIMARY KEY,
            stopNumber INTEGER
        )`);
        db.exec(`CREATE TABLE IF NOT EXISTS ${this.favoritesTableName} (
            userId TEXT NOT NULL,
            stopNumber INTEGER NOT NULL,
            addedAt TEXT NOT NULL,
            PRIMARY KEY (userId, stopNumber)
        )`);
        db.exec(`CREATE TABLE IF NOT EXISTS ${this.widgetTableName} (
            deviceId TEXT PRIMARY KEY,
            userId TEXT NOT NULL,
            packageId TEXT NOT NULL,
            installedAt TEXT NOT NULL,
            lastPushHash TEXT
        )`);
    }

    private async getDb(): Promise<SyncDatabase> {
        if (this.closed) {
            throw new Error('SQLiteStorage is closed');
        }
        return this.dbReady;
    }

    public close(): void {
        if (this.closed) return;
        this.closed = true;
        if (this.db) {
            this.db.close();
            this.db = undefined;
        }
    }

    public async getStop(userId: string): Promise<number | undefined> {
        const db = await this.getDb();
        const row = db
            .prepare(`SELECT stopNumber FROM ${this.tableName} WHERE userId = ?`)
            .get(userId) as { stopNumber: number | null } | null | undefined;
        return row && row.stopNumber !== null ? row.stopNumber : undefined;
    }

    public async getFavorites(userId: string): Promise<number[]> {
        const db = await this.getDb();
        const rows = db
            .prepare(`SELECT stopNumber FROM ${this.favoritesTableName} WHERE userId = ? ORDER BY addedAt DESC`)
            .all(userId) as { stopNumber: number }[];
        if (rows.length) return rows.map(r => r.stopNumber);
        const one = await this.getStop(userId);
        return one === undefined ? [] : [one];
    }

    public async saveStop(userId: string, stopNumber: number): Promise<void> {
        const db = await this.getDb();
        const addedAt = new Date().toISOString();
        db.exec('BEGIN');
        try {
            db.prepare(`INSERT OR REPLACE INTO ${this.tableName} (userId, stopNumber) VALUES (?, ?)`).run(userId, stopNumber);
            db.prepare(
                `INSERT INTO ${this.favoritesTableName} (userId, stopNumber, addedAt) VALUES (?, ?, ?)
                 ON CONFLICT(userId, stopNumber) DO UPDATE SET addedAt = excluded.addedAt`,
            ).run(userId, stopNumber, addedAt);
            db.prepare(
                `DELETE FROM ${this.favoritesTableName}
                 WHERE userId = ? AND stopNumber NOT IN (
                    SELECT stopNumber FROM ${this.favoritesTableName} WHERE userId = ? ORDER BY addedAt DESC LIMIT ?
                 )`,
            ).run(userId, userId, MAX_FAVORITES);
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
    }

    // -----------------------------------------------------------------------
    // Widget devices
    //
    // A widget reads from the device data store, it never calls the skill, so the only way to
    // keep it current is for the server to push. That means remembering which devices installed
    // it (Alexa.DataStore.PackageManager.UsagesInstalled) and which removed it.
    // -----------------------------------------------------------------------

    public async addWidgetDevice(deviceId: string, userId: string, packageId: string): Promise<void> {
        const db = await this.getDb();
        // Re-installing clears lastPushHash so the next tick pushes a full payload.
        db.prepare(
            `INSERT OR REPLACE INTO ${this.widgetTableName} (deviceId, userId, packageId, installedAt, lastPushHash)
             VALUES (?, ?, ?, ?, NULL)`,
        ).run(deviceId, userId, packageId, new Date().toISOString());
    }

    public async removeWidgetDevice(deviceId: string, packageId: string): Promise<void> {
        const db = await this.getDb();
        db.prepare(
            `DELETE FROM ${this.widgetTableName} WHERE deviceId = ? AND packageId = ?`,
        ).run(deviceId, packageId);
    }

    /** Every installed device with the stop its owner saved (undefined when they saved none). */
    public async getWidgetDevices(): Promise<WidgetDevice[]> {
        const db = await this.getDb();
        const rows = db
            .prepare(
                `SELECT w.deviceId, w.userId, w.lastPushHash, s.stopNumber
                 FROM ${this.widgetTableName} w
                 LEFT JOIN ${this.tableName} s ON s.userId = w.userId`,
            )
            .all() as { deviceId: string; userId: string; lastPushHash: string | null; stopNumber: number | null }[];
        return rows.map(r => ({
            deviceId: r.deviceId,
            userId: r.userId,
            stopNumber: r.stopNumber ?? undefined,
            lastPushHash: r.lastPushHash ?? undefined,
        }));
    }

    public async setWidgetPushHash(deviceId: string, hash: string): Promise<void> {
        const db = await this.getDb();
        db.prepare(
            `UPDATE ${this.widgetTableName} SET lastPushHash = ? WHERE deviceId = ?`,
        ).run(hash, deviceId);
    }
}

/**
 * Keeps everything in memory: for the tests, and for local runs with STORAGE=memory.
 * Saved stops are lost on restart, so never use it in production.
 */
export class MemoryStorage implements IStorageService {
    private readonly stops = new Map<string, number>();
    /** Newest first. */
    private readonly favorites = new Map<string, number[]>();
    private readonly devices = new Map<string, { userId: string; packageId: string; lastPushHash?: string }>();

    async getStop(userId: string): Promise<number | undefined> {
        return this.stops.get(userId);
    }

    async getFavorites(userId: string): Promise<number[]> {
        const list = this.favorites.get(userId);
        if (list?.length) return list;
        const one = this.stops.get(userId);
        return one === undefined ? [] : [one];
    }

    async saveStop(userId: string, stopNumber: number): Promise<void> {
        this.stops.set(userId, stopNumber);
        const list = (this.favorites.get(userId) ?? []).filter(n => n !== stopNumber);
        list.unshift(stopNumber);
        this.favorites.set(userId, list.slice(0, MAX_FAVORITES));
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

/** SQLite unless STORAGE=memory. */
export function createStorage(): IStorageService {
    if (process.env.STORAGE === 'memory') {
        console.warn('[storage] STORAGE=memory: saved stops live in memory and are lost on restart. Local use only.');
        return new MemoryStorage();
    }
    return new SQLiteStorage();
}
