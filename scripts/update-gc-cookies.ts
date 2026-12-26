#!/usr/bin/env node
/**
 * One-command GamersClub cookie updater — `pnpm run gc:cookies`.
 *
 * Reads cookies from the clipboard (DevTools Cookies TSV, `Cookie:` header, or
 * KEY=VALUE lines), optionally from `--file <path>` or `--stdin`, validates
 * them live against `GC_SMOKE_ACTIVE_STEAM_ID` (unless `--skip-verify`), and
 * writes them atomically to `.env`. The running `proxy-local` process
 * hot-reloads `.env` on mtime change — zero tunnel restart, zero Vercel deploy.
 *
 * Usage:
 *   pnpm run gc:cookies
 *   pnpm run gc:cookies -- --file cookies.txt --delete-file
 *   pnpm run gc:cookies -- --ua "Mozilla/5.0 ..."
 *   pnpm run gc:cookies -- --skip-verify
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { loadEnv, parseEnvFile } from '../src/lib/env';
import { resetGcAuthState } from '../src/proxy-local/utils/gcAuthAlerts';
import {
  classifyGamersClub403,
  describeAuthCause,
} from '../src/proxy-local/utils/gcAuthError';
import {
  DEFAULT_GAMERSCLUB_USER_AGENT,
  updateEnvKeys,
} from '../src/proxy-local/utils/gcCredentials';
import { parseGcCookies } from '../src/proxy-local/utils/parseGcCookies';

const BASE_URL = 'https://gamersclub.com.br';
const STEAM64_ID_REGEX = /^\d{17}$/;

export type UpdateGcCookiesArgs = {
  file?: string;
  deleteFile?: boolean;
  stdin?: boolean;
  userAgent?: string;
  skipVerify?: boolean;
};

export type VerifyCookiesResult =
  | { ok: true; playerName: string | null }
  | { ok: false; reason: string };

export type UpdateGcCookiesDeps = {
  envPath?: string;
  statePath?: string;
  readClipboard?: () => string;
  readStdin?: () => string;
  verifyCookies?: (params: {
    sessionCookie: string;
    cfClearance: string;
    userAgent: string;
    steamId: string;
  }) => Promise<VerifyCookiesResult>;
  log?: (msg: string) => void;
  error?: (msg: string) => void;
};

export const parseCliArgs = (argv: string[]): UpdateGcCookiesArgs => {
  const args: UpdateGcCookiesArgs = {
    deleteFile: false,
    stdin: false,
    skipVerify: false,
  };

  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    if (token === '--file' && argv[i + 1]) {
      args.file = argv[i + 1];
      i += 2;
    } else if (token === '--ua' && argv[i + 1]) {
      args.userAgent = argv[i + 1];
      i += 2;
    } else if (token === '--delete-file') {
      args.deleteFile = true;
      i += 1;
    } else if (token === '--stdin') {
      args.stdin = true;
      i += 1;
    } else if (token === '--skip-verify') {
      args.skipVerify = true;
      i += 1;
    } else {
      i += 1;
    }
  }

  return args;
};

const defaultReadClipboard = (): string => {
  if (process.platform === 'win32') {
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Get-Clipboard -Raw'],
      { encoding: 'utf8', timeout: 5000 },
    );
  }
  if (process.platform === 'darwin') {
    return execFileSync('pbpaste', [], { encoding: 'utf8', timeout: 5000 });
  }
  return execFileSync('xclip', ['-o', '-selection', 'clipboard'], {
    encoding: 'utf8',
    timeout: 5000,
  });
};

const defaultReadStdin = (): string => fs.readFileSync(0, 'utf8');

const extractProfileName = (html: string): string | null => {
  const $ = cheerio.load(html);
  let found: string | null = null;
  $('.gc-list-item').each((_, el) => {
    if ($(el).find('.gc-list-title').text().trim() === 'Nome') {
      found = $(el).find('.gc-list-text').text().trim();
      return false;
    }
    return true;
  });
  return found;
};

export const defaultVerifyCookies = async ({
  sessionCookie,
  cfClearance,
  userAgent,
  steamId,
}: {
  sessionCookie: string;
  cfClearance: string;
  userAgent: string;
  steamId: string;
}): Promise<VerifyCookiesResult> => {
  const cookie = `gclubsess=${sessionCookie}; cf_clearance=${cfClearance}`;
  const searchUrl = `${BASE_URL}/buscar?busca=${encodeURIComponent(
    `https://steamcommunity.com/profiles/${steamId}/`,
  )}`;

  try {
    const searchRes = await axios.get(searchUrl, {
      maxRedirects: 0,
      timeout: 15000,
      headers: { 'User-Agent': userAgent, Cookie: cookie },
      validateStatus: (status) =>
        (status >= 200 && status < 300) || status === 307,
    });

    if (searchRes.status !== 307 || !searchRes.headers?.location) {
      return {
        ok: false,
        reason: `Unexpected /buscar status ${searchRes.status} for smoke Steam ID ${steamId}`,
      };
    }

    const { location } = searchRes.headers;
    const profileUrl = location.startsWith('http')
      ? location
      : `${BASE_URL}${location}`;

    const profileRes = await axios.get(profileUrl, {
      maxRedirects: 0,
      timeout: 20000,
      headers: {
        'User-Agent': userAgent,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        Cookie: cookie,
      },
      validateStatus: (status) => status >= 200 && status < 300,
    });

    if (profileRes.status < 200 || profileRes.status >= 300) {
      return {
        ok: false,
        reason: `Unexpected profile status ${profileRes.status} (possible redirect/login wall).`,
      };
    }

    const playerName = extractProfileName(String(profileRes.data));
    if (!playerName) {
      return {
        ok: false,
        reason:
          'Profile page loaded without expected "Nome" field (possible login wall or markup drift).',
      };
    }

    return { ok: true, playerName };
  } catch (err) {
    const cause = classifyGamersClub403(err);
    if (cause) {
      return {
        ok: false,
        reason: `${cause}: ${describeAuthCause(cause)}`,
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `Live verification failed: ${msg}` };
  }
};

const readEnvValue = (envPath: string, key: string): string | undefined => {
  if (process.env[key]) return process.env[key];
  if (!fs.existsSync(envPath)) return undefined;
  const entries = parseEnvFile(fs.readFileSync(envPath, 'utf8'));
  const found = entries.find((entry) => entry.key === key);
  return found?.value || undefined;
};

const sanitizeSteamId = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const match = raw.match(/(\d{17})/);
  return match && STEAM64_ID_REGEX.test(match[1]) ? match[1] : null;
};

export const runUpdateGcCookies = async (
  args: UpdateGcCookiesArgs,
  deps?: UpdateGcCookiesDeps,
): Promise<number> => {
  const envPath = deps?.envPath ?? path.resolve(process.cwd(), '.env');
  const log =
    deps?.log ??
    ((msg: string) => {
      // eslint-disable-next-line no-console
      console.log(msg);
    });
  const errorLog =
    deps?.error ??
    ((msg: string) => {
      // eslint-disable-next-line no-console
      console.error(msg);
    });

  let rawInput: string;
  try {
    if (args.file) {
      rawInput = fs.readFileSync(args.file, 'utf8');
    } else if (args.stdin) {
      rawInput = (deps?.readStdin ?? defaultReadStdin)();
    } else {
      rawInput = (deps?.readClipboard ?? defaultReadClipboard)();
    }
  } catch (err) {
    errorLog(
      `Failed to read cookie input: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }

  const parsed = parseGcCookies(rawInput);
  if (!parsed.ok) {
    errorLog(`Invalid cookie input: ${parsed.error}`);
    return 1;
  }

  const { sessionCookie, cfClearance, sessionExpiresAt } = parsed.cookies;
  const effectiveUa =
    args.userAgent ??
    readEnvValue(envPath, 'GAMERSCLUB_USER_AGENT') ??
    DEFAULT_GAMERSCLUB_USER_AGENT;

  if (!args.skipVerify) {
    const smokeId = sanitizeSteamId(
      readEnvValue(envPath, 'GC_SMOKE_ACTIVE_STEAM_ID'),
    );
    if (!smokeId) {
      log(
        'GC_SMOKE_ACTIVE_STEAM_ID not set — skipping live verification (pass --skip-verify to silence).',
      );
    } else {
      const verify = deps?.verifyCookies ?? defaultVerifyCookies;
      const check = await verify({
        sessionCookie,
        cfClearance,
        userAgent: effectiveUa,
        steamId: smokeId,
      });
      if (!check.ok) {
        errorLog(`Cookie verification failed — .env was NOT modified.`);
        errorLog(`Reason: ${check.reason}`);
        return 1;
      }
      log(
        `Verified live against GamersClub (player: ${check.playerName ?? 'resolved'}).`,
      );
    }
  }

  const updates: Partial<Record<string, string>> = {
    GAMERSCLUB_SESSION_COOKIE: sessionCookie,
    GAMERSCLUB_CF_CLEARANCE: cfClearance,
  };
  if (args.userAgent) {
    updates.GAMERSCLUB_USER_AGENT = args.userAgent;
  }

  updateEnvKeys(envPath, updates);
  resetGcAuthState({ statePath: deps?.statePath });

  if (args.file && args.deleteFile) {
    try {
      fs.unlinkSync(args.file);
      log(`Deleted temporary input file: ${args.file}`);
    } catch (err) {
      errorLog(
        `Warning: cookies updated, but failed to delete ${args.file}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  log(
    `Updated .env (gclubsess len=${sessionCookie.length}, cf_clearance len=${cfClearance.length}${
      sessionExpiresAt ? `, session expires ${sessionExpiresAt}` : ''
    }).`,
  );
  log(
    'Running osint-tunnel proxy will hot-reload automatically on the next live scrape — no tunnel restart or Vercel redeploy needed.',
  );

  return 0;
};

if (require.main === module) {
  loadEnv();
  const parsedArgs = parseCliArgs(process.argv.slice(2));
  runUpdateGcCookies(parsedArgs)
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error(
        `Unexpected error: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
}
