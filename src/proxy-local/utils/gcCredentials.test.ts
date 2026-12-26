/**
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_GAMERSCLUB_USER_AGENT,
  getGamersClubCredentials,
  resetCredentialsState,
  setOnCredentialsReloaded,
  updateEnvKeys,
} from './gcCredentials';

const ORIGINAL_SESSION = process.env.GAMERSCLUB_SESSION_COOKIE;
const ORIGINAL_CLEARANCE = process.env.GAMERSCLUB_CF_CLEARANCE;
const ORIGINAL_UA = process.env.GAMERSCLUB_USER_AGENT;

const restoreEnv = () => {
  if (ORIGINAL_SESSION === undefined) {
    delete process.env.GAMERSCLUB_SESSION_COOKIE;
  } else {
    process.env.GAMERSCLUB_SESSION_COOKIE = ORIGINAL_SESSION;
  }
  if (ORIGINAL_CLEARANCE === undefined) {
    delete process.env.GAMERSCLUB_CF_CLEARANCE;
  } else {
    process.env.GAMERSCLUB_CF_CLEARANCE = ORIGINAL_CLEARANCE;
  }
  if (ORIGINAL_UA === undefined) {
    delete process.env.GAMERSCLUB_USER_AGENT;
  } else {
    process.env.GAMERSCLUB_USER_AGENT = ORIGINAL_UA;
  }
};

describe('gcCredentials', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-creds-test-'));
    resetCredentialsState();
    setOnCredentialsReloaded(null);
    delete process.env.GAMERSCLUB_SESSION_COOKIE;
    delete process.env.GAMERSCLUB_CF_CLEARANCE;
    delete process.env.GAMERSCLUB_USER_AGENT;
  });

  afterEach(() => {
    setOnCredentialsReloaded(null);
    resetCredentialsState();
    restoreEnv();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reads process.env directly without touching disk when envPath is omitted under NODE_ENV=test', () => {
    process.env.GAMERSCLUB_SESSION_COOKIE = 'env-sess';
    process.env.GAMERSCLUB_CF_CLEARANCE = 'env-cf';

    const creds = getGamersClubCredentials();

    expect(creds).toEqual({
      sessionCookie: 'env-sess',
      cfClearance: 'env-cf',
      userAgent: DEFAULT_GAMERSCLUB_USER_AGENT,
      reloaded: false,
    });
  });

  it('does NOT fire onReload on cold initial read or unrelated .env edits, and fires only when a GAMERSCLUB_* value changes', () => {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(
      envPath,
      [
        'LOCAL_PROXY_URL="https://old.trycloudflare.com"',
        'GAMERSCLUB_SESSION_COOKIE="sess-v1"',
        'GAMERSCLUB_CF_CLEARANCE="cf-v1"',
        'GAMERSCLUB_USER_AGENT="UA-v1"',
      ].join('\n'),
      'utf8',
    );

    const onReload = jest.fn();
    setOnCredentialsReloaded(onReload);

    // Cold boot read: loads values from disk without resetting persisted alerts.
    const first = getGamersClubCredentials({ envPath });
    expect(first).toEqual({
      sessionCookie: 'sess-v1',
      cfClearance: 'cf-v1',
      userAgent: 'UA-v1',
      reloaded: false,
    });
    expect(onReload).not.toHaveBeenCalled();

    // Same mtime -> no reload.
    const second = getGamersClubCredentials({ envPath });
    expect(second.reloaded).toBe(false);
    expect(second.sessionCookie).toBe('sess-v1');
    expect(onReload).not.toHaveBeenCalled();

    // Unrelated key edited (e.g. start-tunnel updating LOCAL_PROXY_URL) -> must NOT fire onReload.
    fs.writeFileSync(
      envPath,
      [
        'LOCAL_PROXY_URL="https://new.trycloudflare.com"',
        'GAMERSCLUB_SESSION_COOKIE="sess-v1"',
        'GAMERSCLUB_CF_CLEARANCE="cf-v1"',
        'GAMERSCLUB_USER_AGENT="UA-v1"',
      ].join('\n'),
      'utf8',
    );
    const t1 = new Date(Date.now() + 5000);
    fs.utimesSync(envPath, t1, t1);

    const unrelated = getGamersClubCredentials({ envPath });
    expect(unrelated.reloaded).toBe(false);
    expect(onReload).not.toHaveBeenCalled();

    // Actual GAMERSCLUB_* cookie change -> reloads and fires onReload once.
    fs.writeFileSync(
      envPath,
      [
        'LOCAL_PROXY_URL="https://new.trycloudflare.com"',
        'GAMERSCLUB_SESSION_COOKIE="sess-v2"',
        'GAMERSCLUB_CF_CLEARANCE="cf-v2"',
        'GAMERSCLUB_USER_AGENT="UA-v2"',
      ].join('\n'),
      'utf8',
    );
    const t2 = new Date(Date.now() + 10000);
    fs.utimesSync(envPath, t2, t2);

    const third = getGamersClubCredentials({ envPath });
    expect(third).toEqual({
      sessionCookie: 'sess-v2',
      cfClearance: 'cf-v2',
      userAgent: 'UA-v2',
      reloaded: true,
    });
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('falls back gracefully to process.env when the .env file does not exist', () => {
    process.env.GAMERSCLUB_SESSION_COOKIE = 'fallback-sess';
    process.env.GAMERSCLUB_CF_CLEARANCE = 'fallback-cf';

    const creds = getGamersClubCredentials({
      envPath: path.join(tmpDir, 'nonexistent.env'),
    });

    expect(creds).toEqual({
      sessionCookie: 'fallback-sess',
      cfClearance: 'fallback-cf',
      userAgent: DEFAULT_GAMERSCLUB_USER_AGENT,
      reloaded: false,
    });
  });

  it('updateEnvKeys preserves comments, unrelated keys, and CRLF endings, appends missing keys, and leaves no tmp file', () => {
    const envPath = path.join(tmpDir, '.env');
    const original = [
      '# Top comment',
      'STEAM_API_KEY="keep-me"',
      'GAMERSCLUB_SESSION_COOKIE="old-sess"',
      'LOCAL_PROXY_URL="https://example.trycloudflare.com"',
    ].join('\r\n');
    fs.writeFileSync(envPath, original, 'utf8');

    updateEnvKeys(envPath, {
      GAMERSCLUB_SESSION_COOKIE: 'new-sess',
      GAMERSCLUB_CF_CLEARANCE: 'new-cf',
    });

    const updated = fs.readFileSync(envPath, 'utf8');
    expect(updated).toContain('\r\n');
    expect(updated).toContain('# Top comment\r\n');
    expect(updated).toContain('STEAM_API_KEY="keep-me"\r\n');
    expect(updated).toContain('GAMERSCLUB_SESSION_COOKIE="new-sess"\r\n');
    expect(updated).toContain(
      'LOCAL_PROXY_URL="https://example.trycloudflare.com"\r\n',
    );
    expect(updated).toContain('GAMERSCLUB_CF_CLEARANCE="new-cf"');
    expect(updated).not.toContain('old-sess');

    const files = fs.readdirSync(tmpDir);
    expect(files).toEqual(['.env']);
  });

  it('updateEnvKeys preserves LF line endings when file uses LF', () => {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(envPath, 'GAMERSCLUB_SESSION_COOKIE="old"\n', 'utf8');

    updateEnvKeys(envPath, { GAMERSCLUB_SESSION_COOKIE: 'fresh' });

    const updated = fs.readFileSync(envPath, 'utf8');
    expect(updated).toBe('GAMERSCLUB_SESSION_COOKIE="fresh"\n');
    expect(updated).not.toContain('\r\n');
  });

  it('updateEnvKeys rejects values containing CR, LF, double quotes, or backslashes without modifying the file', () => {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(envPath, 'GAMERSCLUB_SESSION_COOKIE="safe"\n', 'utf8');

    expect(() =>
      updateEnvKeys(envPath, {
        GAMERSCLUB_SESSION_COOKIE: 'bad\nINJECTED=1',
      }),
    ).toThrow(/newline|line break/i);

    expect(() =>
      updateEnvKeys(envPath, {
        GAMERSCLUB_USER_AGENT: 'Mozilla/5.0 "quoted"',
      }),
    ).toThrow(/quote|backslash/i);

    expect(() =>
      updateEnvKeys(envPath, {
        GAMERSCLUB_CF_CLEARANCE: 'bad\\slash',
      }),
    ).toThrow(/quote|backslash/i);

    expect(fs.readFileSync(envPath, 'utf8')).toBe(
      'GAMERSCLUB_SESSION_COOKIE="safe"\n',
    );
  });
});
