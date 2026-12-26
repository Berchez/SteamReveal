/**
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import axios from 'axios';
import {
  clearAuthStateCacheForTests,
  getGcAuthHealth,
  handleGcAuthFailure,
} from '../src/proxy-local/utils/gcAuthAlerts';
import {
  defaultVerifyCookies,
  parseCliArgs,
  runUpdateGcCookies,
} from './update-gc-cookies';

const ORIGINAL_SMOKE_ID = process.env.GC_SMOKE_ACTIVE_STEAM_ID;
const ORIGINAL_UA = process.env.GAMERSCLUB_USER_AGENT;

const SAMPLE_TSV = [
  'i18next\tplayer\tgamersclub.com.br\t/\tSession',
  'gclubsess\tnew_sess_secret_abc123\t.gamersclub.com.br\t/\t2027-01-05T12:00:00.000Z',
  'cf_clearance\tnew_cf_secret_xyz789\t.gamersclub.com.br\t/\t2027-12-25T12:00:00.000Z',
].join('\r\n');

describe('scripts/update-gc-cookies', () => {
  let tmpDir: string;
  let envPath: string;
  let statePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-cli-test-'));
    envPath = path.join(tmpDir, '.env');
    statePath = path.join(tmpDir, 'gc-auth-state.json');
    fs.writeFileSync(
      envPath,
      [
        'STEAM_API_KEY="stay-intact"',
        'GAMERSCLUB_SESSION_COOKIE="old_sess"',
        'GAMERSCLUB_CF_CLEARANCE="old_cf"',
        'GC_SMOKE_ACTIVE_STEAM_ID="76561198000000001"',
      ].join('\n') + '\n',
      'utf8',
    );
    process.env.GC_SMOKE_ACTIVE_STEAM_ID = '76561198000000001';
    delete process.env.GAMERSCLUB_USER_AGENT;
    clearAuthStateCacheForTests();
  });

  afterEach(() => {
    clearAuthStateCacheForTests();
    if (ORIGINAL_SMOKE_ID === undefined) {
      delete process.env.GC_SMOKE_ACTIVE_STEAM_ID;
    } else {
      process.env.GC_SMOKE_ACTIVE_STEAM_ID = ORIGINAL_SMOKE_ID;
    }
    if (ORIGINAL_UA === undefined) {
      delete process.env.GAMERSCLUB_USER_AGENT;
    } else {
      process.env.GAMERSCLUB_USER_AGENT = ORIGINAL_UA;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parses CLI flags accurately', () => {
    expect(
      parseCliArgs([
        '--file',
        'cookies.txt',
        '--delete-file',
        '--ua',
        'Edge/153',
        '--skip-verify',
      ]),
    ).toEqual({
      file: 'cookies.txt',
      deleteFile: true,
      stdin: false,
      userAgent: 'Edge/153',
      skipVerify: true,
    });
  });

  it('imports from clipboard, validates live, updates .env atomically, resets auth state, and never prints secrets', async () => {
    await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000001',
      {
        statePath,
        sendEmail: jest.fn().mockResolvedValue(undefined),
        sendWindowsToast: jest.fn().mockResolvedValue(undefined),
      },
    );
    expect(getGcAuthHealth({ statePath }).status).toBe('expired');

    const logs: string[] = [];
    const errors: string[] = [];
    const verifyCookies = jest
      .fn()
      .mockResolvedValue({ ok: true, playerName: 'TestPlayer' });

    const code = await runUpdateGcCookies(
      {},
      {
        envPath,
        statePath,
        readClipboard: () => SAMPLE_TSV,
        verifyCookies,
        log: (m) => logs.push(m),
        error: (m) => errors.push(m),
      },
    );

    expect(code).toBe(0);
    expect(errors).toEqual([]);
    expect(verifyCookies).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionCookie: 'new_sess_secret_abc123',
        cfClearance: 'new_cf_secret_xyz789',
        steamId: '76561198000000001',
      }),
    );

    const updatedEnv = fs.readFileSync(envPath, 'utf8');
    expect(updatedEnv).toContain('STEAM_API_KEY="stay-intact"');
    expect(updatedEnv).toContain(
      'GAMERSCLUB_SESSION_COOKIE="new_sess_secret_abc123"',
    );
    expect(updatedEnv).toContain(
      'GAMERSCLUB_CF_CLEARANCE="new_cf_secret_xyz789"',
    );

    expect(getGcAuthHealth({ statePath }).status).toBe('ok');

    const combinedOutput = logs.join('\n');
    expect(combinedOutput).toContain('TestPlayer');
    expect(combinedOutput).not.toContain('new_sess_secret_abc123');
    expect(combinedOutput).not.toContain('new_cf_secret_xyz789');
  });

  it('refuses to overwrite .env when live verification fails', async () => {
    const errors: string[] = [];
    const verifyCookies = jest.fn().mockResolvedValue({
      ok: false,
      reason: 'cloudflare_challenge: cf_clearance rejected',
    });

    const code = await runUpdateGcCookies(
      {},
      {
        envPath,
        statePath,
        readClipboard: () => SAMPLE_TSV,
        verifyCookies,
        log: jest.fn(),
        error: (m) => errors.push(m),
      },
    );

    expect(code).toBe(1);
    expect(errors.join('\n')).toContain('cloudflare_challenge');
    const unchangedEnv = fs.readFileSync(envPath, 'utf8');
    expect(unchangedEnv).toContain('GAMERSCLUB_SESSION_COOKIE="old_sess"');
    expect(unchangedEnv).toContain('GAMERSCLUB_CF_CLEARANCE="old_cf"');
  });

  it('updates .env without verifying when --skip-verify is passed and writes --ua when supplied', async () => {
    const verifyCookies = jest.fn();

    const code = await runUpdateGcCookies(
      { skipVerify: true, userAgent: 'Mozilla/5.0 CustomEdge/153' },
      {
        envPath,
        statePath,
        readClipboard: () => SAMPLE_TSV,
        verifyCookies,
        log: jest.fn(),
        error: jest.fn(),
      },
    );

    expect(code).toBe(0);
    expect(verifyCookies).not.toHaveBeenCalled();
    const updatedEnv = fs.readFileSync(envPath, 'utf8');
    expect(updatedEnv).toContain(
      'GAMERSCLUB_USER_AGENT="Mozilla/5.0 CustomEdge/153"',
    );
  });

  it('reads --file and deletes it with --delete-file ONLY after success', async () => {
    const cookieFile = path.join(tmpDir, 'cookies.txt');
    fs.writeFileSync(cookieFile, SAMPLE_TSV, 'utf8');

    // Failure keeps the file intact.
    const failCode = await runUpdateGcCookies(
      { file: cookieFile, deleteFile: true },
      {
        envPath,
        statePath,
        verifyCookies: jest
          .fn()
          .mockResolvedValue({ ok: false, reason: 'bad' }),
        log: jest.fn(),
        error: jest.fn(),
      },
    );
    expect(failCode).toBe(1);
    expect(fs.existsSync(cookieFile)).toBe(true);

    // Success deletes the file.
    const okCode = await runUpdateGcCookies(
      { file: cookieFile, deleteFile: true },
      {
        envPath,
        statePath,
        verifyCookies: jest
          .fn()
          .mockResolvedValue({ ok: true, playerName: 'OkPlayer' }),
        log: jest.fn(),
        error: jest.fn(),
      },
    );
    expect(okCode).toBe(0);
    expect(fs.existsSync(cookieFile)).toBe(false);
  });

  it('defaultVerifyCookies rejects a soft-200 login wall (missing Nome field) and profile redirects', async () => {
    const getSpy = jest.spyOn(axios, 'get');
    try {
      getSpy
        .mockResolvedValueOnce({
          status: 307,
          headers: { location: '/player/123' },
          data: '',
        })
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<html><title>Login - Gamers Club</title></html>',
        });

      const soft200 = await defaultVerifyCookies({
        sessionCookie: 'sess',
        cfClearance: 'cf',
        userAgent: 'UA',
        steamId: '76561198000000001',
      });
      expect(soft200.ok).toBe(false);

      getSpy
        .mockResolvedValueOnce({
          status: 307,
          headers: { location: '/player/123' },
          data: '',
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: '/login' },
          data: '',
        });

      const redirectRes = await defaultVerifyCookies({
        sessionCookie: 'sess',
        cfClearance: 'cf',
        userAgent: 'UA',
        steamId: '76561198000000001',
      });
      expect(redirectRes.ok).toBe(false);
    } finally {
      getSpy.mockRestore();
    }
  });

  it('returns exit code 1 and leaves .env untouched on invalid clipboard content', async () => {
    const errors: string[] = [];

    const code = await runUpdateGcCookies(
      {},
      {
        envPath,
        statePath,
        readClipboard: () => 'gclubsess=only_session_no_cf',
        log: jest.fn(),
        error: (m) => errors.push(m),
      },
    );

    expect(code).toBe(1);
    expect(errors.join('\n')).toContain('cf_clearance');
    expect(fs.readFileSync(envPath, 'utf8')).toContain(
      'GAMERSCLUB_SESSION_COOKIE="old_sess"',
    );
  });
});
