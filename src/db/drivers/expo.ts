import * as SQLite from 'expo-sqlite';

import type { SqlDriver, SqlValue } from '../driver';

export async function openExpoDriver(name: string, directory?: string): Promise<SqlDriver> {
  const db = await SQLite.openDatabaseAsync(name, undefined, directory);
  return {
    exec: (sql) => db.execAsync(sql),
    async run(sql, params: SqlValue[] = []) {
      const r = await db.runAsync(sql, params);
      return { changes: r.changes, lastInsertRowId: r.lastInsertRowId };
    },
    all: <T,>(sql: string, params: SqlValue[] = []) => db.getAllAsync<T>(sql, params),
    get: <T,>(sql: string, params: SqlValue[] = []) => db.getFirstAsync<T>(sql, params),
    async transaction<T>(fn: () => Promise<T>) {
      let result!: T;
      await db.withTransactionAsync(async () => {
        result = await fn();
      });
      return result;
    },
    close: () => db.closeAsync(),
  };
}
