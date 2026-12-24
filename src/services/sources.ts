import { deleteSource, listSources, saveSource } from '@/db/store';
import { createSource, type BookSource, type S3Config } from '@/sources';

import { getDb } from './db';
import { deleteSourceSecret, getSourceSecret, setSourceSecret } from './secrets';

/** What is persisted in SQLite: everything except the secret key. */
export type StoredS3Config = Omit<S3Config, 'secretAccessKey'>;

export interface ConfiguredSource {
  id: number;
  name: string;
  config: StoredS3Config;
  secretAccessKey: string;
  source: BookSource;
}

/** v1 has a single source; the schema already allows several. */
export async function loadSource(): Promise<ConfiguredSource | null> {
  const [row] = await listSources(await getDb());
  if (!row || row.kind !== 's3') return null;
  const config = row.config as StoredS3Config;
  const secretAccessKey = (await getSourceSecret(row.id)) ?? '';
  return {
    id: row.id,
    name: row.name,
    config,
    secretAccessKey,
    source: createSource({ kind: 's3', ...config, secretAccessKey }),
  };
}

/** Verifies the connection before anything is persisted. Rejects with a SourceError. */
export async function saveS3Source(config: S3Config, existingId?: number): Promise<void> {
  await createSource({ kind: 's3', ...config }).test();
  const { secretAccessKey, ...stored } = config;
  const id = await saveSource(await getDb(), { id: existingId, kind: 's3', name: config.bucket, config: stored });
  await setSourceSecret(id, secretAccessKey);
}

export async function removeSource(id: number): Promise<void> {
  await deleteSource(await getDb(), id);
  await deleteSourceSecret(id);
}
