import type { SqlDriver } from '@/db/driver';
import { openExpoDriver } from '@/db/drivers/expo';
import { migrate } from '@/db/schema';

let opening: Promise<SqlDriver> | null = null;

/** The app's single store connection, migrated on first use. */
export function getDb(): Promise<SqlDriver> {
  opening ??= (async () => {
    const db = await openExpoDriver('lex.db');
    await migrate(db);
    return db;
  })();
  return opening;
}
