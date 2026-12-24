import { S3Source } from './s3';
import type { BookSource, SourceConfig } from './types';

export * from './types';

/** Throws a `SourceError` (`config`) if the endpoint or bucket is unusable. */
export function createSource(config: SourceConfig): BookSource {
  switch (config.kind) {
    case 's3':
      return new S3Source(config);
  }
}
