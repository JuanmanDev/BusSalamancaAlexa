declare module 'bun:sqlite' {
    export class Database {
        constructor(
            filename?: string,
            options?: { readonly?: boolean; create?: boolean; readwrite?: boolean; strict?: boolean },
        );
        exec(sql: string): this;
        prepare(sql: string): {
            get(...params: unknown[]): Record<string, unknown> | null;
            all(...params: unknown[]): Record<string, unknown>[];
            run(...params: unknown[]): unknown;
        };
        close(throwOnError?: boolean): void;
    }
}
