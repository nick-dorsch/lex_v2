import { DatabaseSync } from 'node:sqlite';

import type { SqlDriver, SqlValue } from '../driver';

/** node:sqlite-backed driver for unit tests and build tools. Never imported by the app. */
export function openNodeDriver(path = ':memory:', options: { readOnly?: boolean } = {}): SqlDriver {
  const db = new DatabaseSync(path, { readOnly: options.readOnly ?? false });
  return {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params = []) {
      const r = db.prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    async all<T>(sql: string, params: SqlValue[] = []) {
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
    async get<T>(sql: string, params: SqlValue[] = []) {
      return (db.prepare(sql).get(...(params as never[])) as T | undefined) ?? null;
    },
    async transaction(fn) {
      db.exec('BEGIN');
      try {
        const result = await fn();
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async close() {
      db.close();
    },
  };
}
