/**
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { writeOpsLog } from '../../lib/opsLog';
import {
  clearAuthStateCacheForTests,
  getGcAuthHealth,
  handleGcAuthFailure,
  recordGcAuthSuccess,
  resetGcAuthState,
  sendResendEmailWithClient,
} from './gcAuthAlerts';

jest.mock('../../lib/opsLog', () => ({
  writeOpsLog: jest.fn(),
}));

const mockedWriteOpsLog = jest.mocked(writeOpsLog);

const ORIGINAL_ALERT_EMAIL = process.env.GC_ALERT_EMAIL;
const ORIGINAL_FEEDBACK_EMAIL = process.env.FEEDBACK_RESEND_EMAIL;
const ORIGINAL_RESEND_KEY = process.env.RESEND_API_KEY;
const ORIGINAL_SESSION = process.env.GAMERSCLUB_SESSION_COOKIE;
const ORIGINAL_CLEARANCE = process.env.GAMERSCLUB_CF_CLEARANCE;

const restoreEnv = () => {
  const restore = (key: string, val: string | undefined) => {
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  };
  restore('GC_ALERT_EMAIL', ORIGINAL_ALERT_EMAIL);
  restore('FEEDBACK_RESEND_EMAIL', ORIGINAL_FEEDBACK_EMAIL);
  restore('RESEND_API_KEY', ORIGINAL_RESEND_KEY);
  restore('GAMERSCLUB_SESSION_COOKIE', ORIGINAL_SESSION);
  restore('GAMERSCLUB_CF_CLEARANCE', ORIGINAL_CLEARANCE);
};

describe('gcAuthAlerts', () => {
  let tmpDir: string;
  let statePath: string;
  let nowMs: number;

  beforeEach(() => {
    jest.clearAllMocks();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-auth-alerts-'));
    statePath = path.join(tmpDir, 'gc-auth-state.json');
    nowMs = Date.parse('2026-12-25T21:00:00.000Z');
    clearAuthStateCacheForTests();
    delete process.env.GC_ALERT_EMAIL;
    process.env.FEEDBACK_RESEND_EMAIL = 'owner@example.com';
    process.env.RESEND_API_KEY = 're_secret_test_key_123';
    process.env.GAMERSCLUB_SESSION_COOKIE = 'super_secret_sess_value';
    process.env.GAMERSCLUB_CF_CLEARANCE = 'super_secret_cf_clearance_value';
  });

  afterEach(() => {
    clearAuthStateCacheForTests();
    restoreEnv();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns unknown health before any state file exists', () => {
    expect(getGcAuthHealth({ statePath })).toEqual({
      status: 'unknown',
      cause: null,
      lastErrorAt: null,
      lastOkAt: null,
      consecutiveFailures: 0,
    });
  });

  it('logs to opsLog, persists expired state, and sends both email and Windows toast on first 403', async () => {
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const sendWindowsToast = jest.fn().mockResolvedValue(undefined);

    const res = await handleGcAuthFailure(
      { cause: 'session_expired', message: 'gclubsess expired' },
      '76561198977456005',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );

    expect(res).toEqual({ alerted: true });
    expect(mockedWriteOpsLog).toHaveBeenCalledWith(
      'proxy-local',
      'error',
      'GamersClub auth failure',
      expect.objectContaining({
        steamId: '76561198977456005',
        cause: 'session_expired',
        consecutiveFailures: 1,
      }),
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'owner@example.com',
        subject: expect.stringContaining('session_expired'),
      }),
    );
    expect(sendWindowsToast).toHaveBeenCalledTimes(1);
    expect(sendWindowsToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('GamersClub'),
        body: expect.stringContaining('pnpm run gc:cookies'),
      }),
    );

    expect(getGcAuthHealth({ statePath })).toEqual({
      status: 'expired',
      cause: 'session_expired',
      lastErrorAt: '2026-12-25T21:00:00.000Z',
      lastOkAt: null,
      consecutiveFailures: 1,
    });

    // Verify no secrets leaked to disk, email, or toast.
    const serialized = [
      fs.readFileSync(statePath, 'utf8'),
      JSON.stringify(sendEmail.mock.calls),
      JSON.stringify(sendWindowsToast.mock.calls),
    ].join('\n');
    expect(serialized).not.toContain('super_secret_sess_value');
    expect(serialized).not.toContain('super_secret_cf_clearance_value');
    expect(serialized).not.toContain('re_secret_test_key_123');
  });

  it('enforces the 12h cooldown across repeated 403s and across simulated PM2 restarts', async () => {
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const sendWindowsToast = jest.fn().mockResolvedValue(undefined);

    await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000001',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);

    // 1 hour later -> still in cooldown.
    nowMs += 60 * 60 * 1000;
    const second = await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000002',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(second).toEqual({ alerted: false });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendWindowsToast).toHaveBeenCalledTimes(1);
    expect(getGcAuthHealth({ statePath }).consecutiveFailures).toBe(2);

    // Simulate PM2 restart by clearing in-memory cache -> still in cooldown on disk!
    clearAuthStateCacheForTests();
    nowMs += 2 * 60 * 60 * 1000;
    const afterRestart = await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000003',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(afterRestart).toEqual({ alerted: false });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    // Advance past 12h from initial alert -> alerts again.
    nowMs += 10 * 60 * 60 * 1000;
    const afterCooldown = await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000004',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(afterCooldown).toEqual({ alerted: true });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendWindowsToast).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent 403 storms so email and toast fire exactly once', async () => {
    const sendEmail = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 25);
        }),
    );
    const sendWindowsToast = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 25);
        }),
    );

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        handleGcAuthFailure(
          { cause: 'cloudflare_challenge', message: 'cf' },
          `7656119800000000${i}`,
          { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
        ),
      ),
    );

    expect(results.filter((r) => r.alerted)).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendWindowsToast).toHaveBeenCalledTimes(1);
    expect(mockedWriteOpsLog).toHaveBeenCalledTimes(5);
  });

  it('resets state and cooldown on recordGcAuthSuccess and resetGcAuthState', async () => {
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const sendWindowsToast = jest.fn().mockResolvedValue(undefined);

    await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000001',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);

    nowMs += 5000;
    recordGcAuthSuccess({ statePath, now: () => nowMs });
    expect(getGcAuthHealth({ statePath })).toEqual({
      status: 'ok',
      cause: null,
      lastErrorAt: '2026-12-25T21:00:00.000Z',
      lastOkAt: '2026-12-25T21:00:05.000Z',
      consecutiveFailures: 0,
    });

    // Next failure immediately re-alerts because recovery cleared cooldown.
    nowMs += 5000;
    await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired again' },
      '76561198000000002',
      { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
    );
    expect(sendEmail).toHaveBeenCalledTimes(2);

    // resetGcAuthState also clears status + cooldown.
    nowMs += 5000;
    resetGcAuthState({ statePath, now: () => nowMs });
    expect(getGcAuthHealth({ statePath }).status).toBe('ok');
    expect(getGcAuthHealth({ statePath }).consecutiveFailures).toBe(0);
  });

  it('reloads cross-process state file updates immediately on getGcAuthHealth when mtimeMs changes', async () => {
    await handleGcAuthFailure(
      { cause: 'session_expired', message: 'expired' },
      '76561198000000001',
      {
        statePath,
        now: () => nowMs,
        sendEmail: jest.fn().mockResolvedValue(undefined),
        sendWindowsToast: jest.fn().mockResolvedValue(undefined),
      },
    );
    expect(getGcAuthHealth({ statePath }).status).toBe('expired');

    // Simulate external process (`pnpm run gc:cookies`) overwriting statePath on disk.
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        status: 'ok',
        cause: null,
        lastErrorAt: '2026-12-25T21:00:00.000Z',
        lastOkAt: '2026-12-25T21:05:00.000Z',
        lastAlertSentAt: null,
        consecutiveFailures: 0,
      }),
      'utf8',
    );
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(statePath, future, future);

    expect(getGcAuthHealth({ statePath })).toEqual({
      status: 'ok',
      cause: null,
      lastErrorAt: '2026-12-25T21:00:00.000Z',
      lastOkAt: '2026-12-25T21:05:00.000Z',
      consecutiveFailures: 0,
    });
  });

  it('throws when Resend v6 resolves with an API error payload instead of silently succeeding', async () => {
    const fakeClient = {
      emails: {
        send: jest.fn().mockResolvedValue({
          data: null,
          error: { name: 'validation_error', message: 'Unverified recipient' },
        }),
      },
    };

    await expect(
      sendResendEmailWithClient(fakeClient, {
        to: 'owner@example.com',
        subject: 'Alert',
        text: 'Body',
        html: '<p>Body</p>',
      }),
    ).rejects.toThrow(/Unverified recipient/);
  });

  it('never throws even when both sendEmail and sendWindowsToast reject', async () => {
    const sendEmail = jest.fn().mockRejectedValue(new Error('Resend down'));
    const sendWindowsToast = jest
      .fn()
      .mockRejectedValue(new Error('PowerShell failed'));

    await expect(
      handleGcAuthFailure(
        { cause: 'forbidden', message: '403' },
        '76561198000000001',
        { statePath, now: () => nowMs, sendEmail, sendWindowsToast },
      ),
    ).resolves.toEqual({ alerted: true });
  });
});
