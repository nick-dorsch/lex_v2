/**
 * Minimal async SQLite interface. All database code (app store and dictionary
 * lookups) is written against this so it runs on-device via expo-sqlite and in
 * unit tests via node:sqlite.
 */
export type SqlValue = string | number | null | Uint8Array;

export interface SqlDriver {
  /** Execute one or more statements with no parameters (DDL, PRAGMA). */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number; lastInsertRowId: number }>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  get<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  /** Runs fn inside BEGIN/COMMIT, rolling back if it throws. Not re-entrant. */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
