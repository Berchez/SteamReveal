import fs from 'fs';
import path from 'path';
import { parseEnvFile } from '../../lib/env';

/**
 * Browser User-Agent sent with every GamersClub request.
 *
 * WARNING — COUPLED to GAMERSCLUB_CF_CLEARANCE: Cloudflare binds `cf_clearance`
 * to the exact UA that solved the challenge. Whenever refreshing clearance
 * from a browser with a different UA, update GAMERSCLUB_USER_AGENT together.
 */
export const DEFAULT_GAMERSCLUB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36 Edg/152.0.0.0';

const MANAGED_KEYS = [
  'GAMERSCLUB_SESSION_COOKIE',
  'GAMERSCLUB_CF_CLEARANCE',
  'GAMERSCLUB_USER_AGENT',
] as const;

type ManagedKey = (typeof MANAGED_KEYS)[number];

const ENV_KEY_REGEX = /^[A-Z0-9_]+$/;

export type GamersClubCredentials = {
  sessionCookie: string | undefined;
  cfClearance: string | undefined;
  userAgent: string;
  reloaded: boolean;
};

let cachedEnvPath: string | null = null;
let lastMtimeMs: number | null = null;
let onReloadCallback: (() => void) | null = null;

export const setOnCredentialsReloaded = (cb: (() => void) | null): void => {
  onReloadCallback = cb;
};

export const resetCredentialsState = (): void => {
  cachedEnvPath = null;
  lastMtimeMs = null;
};

const isManagedKey = (key: string): key is ManagedKey =>
  (MANAGED_KEYS as readonly string[]).includes(key);

/**
 * Resolves the active GamersClub credentials. Outside `NODE_ENV=test` (or when
 * an explicit `envPath` is passed), checks `.env`'s `mtimeMs` before returning
 * and reloads ONLY the 3 `GAMERSCLUB_*` keys whenever the file changes on disk.
 */
export const getGamersClubCredentials = (options?: {
  envPath?: string;
}): GamersClubCredentials => {
  const shouldCheckDisk =
    options?.envPath !== undefined || process.env.NODE_ENV !== 'test';
  let reloaded = false;

  if (shouldCheckDisk) {
    const envPath = options?.envPath ?? path.resolve(process.cwd(), '.env');
    try {
      const stat = fs.statSync(envPath);
      const isInitialRead = cachedEnvPath !== envPath || lastMtimeMs === null;
      if (isInitialRead || lastMtimeMs !== stat.mtimeMs) {
        const previousValues: Record<ManagedKey, string | undefined> = {
          GAMERSCLUB_SESSION_COOKIE: process.env.GAMERSCLUB_SESSION_COOKIE,
          GAMERSCLUB_CF_CLEARANCE: process.env.GAMERSCLUB_CF_CLEARANCE,
          GAMERSCLUB_USER_AGENT: process.env.GAMERSCLUB_USER_AGENT,
        };
        const content = fs.readFileSync(envPath, 'utf8');
        let anyManagedChanged = false;
        parseEnvFile(content).forEach(({ key, value }) => {
          if (isManagedKey(key)) {
            if (previousValues[key] !== value) {
              anyManagedChanged = true;
            }
            process.env[key] = value;
          }
        });
        cachedEnvPath = envPath;
        lastMtimeMs = stat.mtimeMs;
        if (!isInitialRead && anyManagedChanged) {
          reloaded = true;
          if (onReloadCallback) {
            try {
              onReloadCallback();
            } catch {
              // Best-effort hook — never break credential lookup.
            }
          }
        }
      }
    } catch {
      // Missing or unreadable .env -> fall back cleanly to process.env.
    }
  }

  return {
    sessionCookie: process.env.GAMERSCLUB_SESSION_COOKIE || undefined,
    cfClearance: process.env.GAMERSCLUB_CF_CLEARANCE || undefined,
    userAgent:
      process.env.GAMERSCLUB_USER_AGENT || DEFAULT_GAMERSCLUB_USER_AGENT,
    reloaded,
  };
};

const formatEnvValue = (value: string): string => `"${value}"`;

/**
 * Atomically updates or appends specific keys in a `.env` file while
 * preserving comments, unrelated keys, and the file's existing EOL style.
 */
export const updateEnvKeys = (
  envPath: string,
  updates: Partial<Record<string, string>>,
): void => {
  const entries = Object.entries(updates).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );

  entries.forEach(([key, value]) => {
    if (!ENV_KEY_REGEX.test(key)) {
      throw new Error(`Invalid environment variable key: ${key}`);
    }
    if (/[\r\n]/.test(value)) {
      throw new Error(
        `Refusing to write ${key}: value must not contain newline characters.`,
      );
    }
    if (/["\\]/.test(value)) {
      throw new Error(
        `Refusing to write ${key}: value must not contain double quotes or backslashes (cannot round-trip through parseEnvFile).`,
      );
    }
  });

  if (entries.length === 0) return;

  const existing = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8')
    : '';
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = existing.endsWith('\n');
  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  if (hadTrailingNewline && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const remaining = new Map<string, string>(entries);

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    const nextValue = remaining.get(key);
    if (nextValue === undefined) return line;
    remaining.delete(key);
    return `${key}=${formatEnvValue(nextValue)}`;
  });

  remaining.forEach((value, key) => {
    updatedLines.push(`${key}=${formatEnvValue(value)}`);
  });

  const output = `${updatedLines.join(eol)}${hadTrailingNewline || existing.length === 0 ? eol : ''}`;
  const tmpPath = `${envPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, output, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, envPath);
};
