#!/usr/bin/env node
/**
 * Migrates historical analytics records from analytics-data.json to Turso.
 *
 * Usage:
 *   pnpm run db:migrate-data
 *
 * Required env vars (read from .env):
 *   DATABASE_URL
 *   DATABASE_TOKEN
 *
 * The JSON source is discovered in this order:
 *   1. The newest snapshot under analytics-archive/<date>/analytics-data.json
 *      (the local-only PII archive taken when the proxy store was retired).
 *   2. The legacy path src/proxy-local/utils/analytics-data.json.
 * The .gitignore comment about re-importing from analytics-archive/ refers to
 * #1; the legacy path is kept as a fallback for machines that still have it.
 */
import fs from 'fs';
import path from 'path';
import { createClient } from '@libsql/client';
import { loadEnv, requireRemoteTursoToken } from '../src/lib/env';
import { sanitizeError } from '../src/lib/sanitizeError';

import type { SearchRecord } from '../src/lib/analytics/types';
import { buildStatements, type Statement } from './migrate-utils';

const LEGACY_JSON_PATH = path.resolve(
  process.cwd(),
  'src',
  'proxy-local',
  'utils',
  'analytics-data.json',
);

const findDataFile = (): string | null => {
  const archiveRoot = path.resolve(process.cwd(), 'analytics-archive');
  let newestFile: string | null = null;
  let newestMtime = -1;

  try {
    if (fs.existsSync(archiveRoot)) {
      // Snapshot before iterating (same pattern as src/lib/rateLimit.ts) to
      // appease airbnb's no-restricted-syntax (for...of is banned).
      Array.from(fs.readdirSync(archiveRoot, { withFileTypes: true })).forEach(
        (entry) => {
          if (!entry.isDirectory()) return;
          const candidate = path.join(archiveRoot, entry.name, 'analytics-data.json');
          if (fs.existsSync(candidate)) {
            const mtime = fs.statSync(candidate).mtimeMs;
            if (mtime > newestMtime) {
              newestFile = candidate;
              newestMtime = mtime;
            }
          }
        },
      );
    }
  } catch {
    // Unreadable archive dir — fall through to the legacy path.
  }

  if (newestFile) return newestFile;
  if (fs.existsSync(LEGACY_JSON_PATH)) return LEGACY_JSON_PATH;
  return null;
};

export const MAX_BATCH_STATEMENTS = 500;

export type MigrateRecordsResult = {
  /** Records whose batch committed successfully. */
  migrated: number;
  /** Records skipped during statement assembly (reported individually). */
  skipped: number;
  /** Number of db.batch() flushes that rejected (DB-level constraint failure). */
  chunkFailures: number;
};

type BatchClient = Pick<ReturnType<typeof createClient>, 'batch'>;

const flushStatements = async (
  db: BatchClient,
  statements: Statement[],
  recordCount: number,
  startIndex: number,
  endIndex: number,
): Promise<{ migrated: number; batchFailed: boolean }> => {
  try {
    await db.batch(statements);
    return { migrated: recordCount, batchFailed: false };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `  CHUNK [${startIndex}..${endIndex}) FAILED in db.batch (${recordCount} record(s) not migrated): ${sanitizeError(err)}`,
    );
    return { migrated: 0, batchFailed: true };
  }
};

// Migrates records by flushing db.batch() at record boundaries whenever the
// accumulated statement count reaches MAX_BATCH_STATEMENTS (always allowing a
// single record's full statement set in one atomic batch, even when that
// record alone exceeds MAX_BATCH_STATEMENTS). Isolation has two layers:
//   - Assembly errors (missing profile, unreadable shape) are caught per record
//     here, so one bad legacy record can't abort the migration.
//   - db.batch() is atomic, so a DB-level constraint failure rolls back only
//     the current batch; it's logged with the record range and the migration
//     carries on so the caller can fix and re-run idempotently.
export const migrateRecords = async (
  db: BatchClient,
  records: SearchRecord[],
  onProgress?: (stats: MigrateRecordsResult) => void,
): Promise<MigrateRecordsResult> => {
  let migrated = 0;
  let skipped = 0;
  let chunkFailures = 0;

  let pendingStatements: Statement[] = [];
  let pendingRecords = 0;
  let pendingStartIndex = 0;

  const flush = async (endIndex: number): Promise<void> => {
    if (pendingStatements.length === 0) return;
    const result = await flushStatements(
      db,
      pendingStatements,
      pendingRecords,
      pendingStartIndex,
      endIndex,
    );
    migrated += result.migrated;
    if (result.batchFailed) {
      chunkFailures += 1;
    }
    pendingStatements = [];
    pendingRecords = 0;
    if (onProgress) {
      onProgress({ migrated, skipped, chunkFailures });
    }
  };

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    let recordStatements: Statement[];
    try {
      recordStatements = buildStatements(record);
    } catch (err) {
      skipped += 1;
      // eslint-disable-next-line no-console
      console.error(
        `  SKIPPED record ${i}${record?.id ? ` (id=${record.id})` : ''}: ${sanitizeError(err)}`,
      );
      // eslint-disable-next-line no-continue
      continue;
    }

    // Flush BEFORE adding this record if adding it would cross the cap and we
    // already have accumulated records. A single record larger than the cap
    // still runs atomically in its own batch.
    if (
      pendingStatements.length > 0 &&
      pendingStatements.length + recordStatements.length > MAX_BATCH_STATEMENTS
    ) {
      // eslint-disable-next-line no-await-in-loop
      await flush(i);
    }

    if (pendingRecords === 0) {
      pendingStartIndex = i;
    }
    pendingStatements.push(...recordStatements);
    pendingRecords += 1;

    if (pendingStatements.length >= MAX_BATCH_STATEMENTS) {
      // eslint-disable-next-line no-await-in-loop
      await flush(i + 1);
    }
  }

  await flush(records.length);

  return { migrated, skipped, chunkFailures };
};

async function main(): Promise<void> {
  loadEnv();

  const url = process.env.DATABASE_URL;
  if (!url) {
    // eslint-disable-next-line no-console
    console.error(
      'DATABASE_URL is missing from .env — set it to your Turso database URL and re-run.',
    );
    process.exit(1);
  }

  const tokenError = requireRemoteTursoToken(url, process.env.DATABASE_TOKEN);
  if (tokenError) {
    // eslint-disable-next-line no-console
    console.error(tokenError);
    process.exit(1);
  }

  const jsonPath = findDataFile();
  if (!jsonPath) {
    // eslint-disable-next-line no-console
    console.error(
      `No analytics data found at analytics-archive/<date>/analytics-data.json or ${LEGACY_JSON_PATH} — nothing to migrate.`,
    );
    process.exit(0);
  }

  const raw = fs.readFileSync(jsonPath, 'utf-8');
  const records = JSON.parse(raw) as SearchRecord[];

  if (!Array.isArray(records) || records.length === 0) {
    // eslint-disable-next-line no-console
    console.log(`${path.basename(path.dirname(jsonPath))}/analytics-data.json is empty — nothing to migrate.`);
    process.exit(0);
  }

  // eslint-disable-next-line no-console
  console.log(`Found ${records.length} records in ${jsonPath}`);

  const db = createClient({
    url,
    authToken: process.env.DATABASE_TOKEN || undefined,
  });

  let exitCode = 0;

  try {
    await db.execute('PRAGMA foreign_keys = ON');

    const { migrated, skipped: combinedSkipped, chunkFailures } =
      await migrateRecords(db, records, (progress) => {
        // eslint-disable-next-line no-console
        console.log(
          `  migrated ${progress.migrated}/${records.length}${progress.skipped ? `, skipped ${progress.skipped}` : ''}${progress.chunkFailures ? `, failed chunk(s) ${progress.chunkFailures}` : ''}`,
        );
      });

    if (combinedSkipped > 0 || chunkFailures > 0) {
      // eslint-disable-next-line no-console
      console.error(
        `\u26a0 ${combinedSkipped} record(s) were skipped and ${chunkFailures} chunk(s) failed (see messages above). Fix and re-run for a complete import — the migration is idempotent.`,
      );
      exitCode = 1;
    } else {
      // eslint-disable-next-line no-console
      console.log(`\u2714 Migrated ${migrated} records to Turso.`);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Migration failed:', sanitizeError(err));
    exitCode = 1;
  } finally {
    db.close();
  }

  if (exitCode !== 0) process.exit(exitCode);
}

if (require.main === module) {
  main().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Unexpected error:', sanitizeError(err));
    process.exit(1);
  });
}