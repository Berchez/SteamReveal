import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Resend } from 'resend';
import { writeOpsLog } from '../../lib/opsLog';
import {
  type GamersClubAuthCause,
  type GamersClubAuthErrorInfo,
} from './gcAuthError';

const DEFAULT_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours
const TOAST_TIMEOUT_MS = 5000;
const POWERSHELL_APP_ID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export type GcAuthHealth = {
  status: 'ok' | 'expired' | 'unknown';
  cause: GamersClubAuthCause | null;
  lastErrorAt: string | null;
  lastOkAt: string | null;
  consecutiveFailures: number;
};

type PersistedAuthState = GcAuthHealth & {
  lastAlertSentAt: string | null;
};

export type GcAuthAlertDeps = {
  statePath?: string;
  now?: () => number;
  cooldownMs?: number;
  sendEmail?: (payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }) => Promise<void>;
  sendWindowsToast?: (payload: {
    title: string;
    body: string;
  }) => Promise<void>;
};

const EMPTY_STATE: PersistedAuthState = {
  status: 'unknown',
  cause: null,
  lastErrorAt: null,
  lastOkAt: null,
  lastAlertSentAt: null,
  consecutiveFailures: 0,
};

let cachedPath: string | null = null;
let cachedMtimeMs: number | null = null;
let cachedState: PersistedAuthState | null = null;
let alertInFlight = false;

export const clearAuthStateCacheForTests = (): void => {
  cachedPath = null;
  cachedMtimeMs = null;
  cachedState = null;
  alertInFlight = false;
};

const resolveStatePath = (override?: string): string =>
  override ??
  process.env.GC_AUTH_STATE_PATH ??
  path.resolve(process.cwd(), '.data', 'gc-auth-state.json');

const resolveCooldownMs = (override?: number): number => {
  if (override !== undefined) return override;
  const raw = process.env.GC_ALERT_COOLDOWN_MS;
  if (!raw) return DEFAULT_COOLDOWN_MS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_COOLDOWN_MS;
};

const isValidStatus = (value: unknown): value is GcAuthHealth['status'] =>
  value === 'ok' || value === 'expired' || value === 'unknown';

const isValidCause = (value: unknown): value is GamersClubAuthCause =>
  value === 'missing_credentials' ||
  value === 'session_expired' ||
  value === 'cloudflare_challenge' ||
  value === 'forbidden';

const loadState = (statePath: string): PersistedAuthState => {
  try {
    if (!fs.existsSync(statePath)) {
      cachedPath = statePath;
      cachedMtimeMs = null;
      cachedState = { ...EMPTY_STATE };
      return { ...EMPTY_STATE };
    }
    const { mtimeMs } = fs.statSync(statePath);
    if (
      cachedPath === statePath &&
      cachedMtimeMs === mtimeMs &&
      cachedState !== null
    ) {
      return { ...cachedState };
    }
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedAuthState>;
    const normalized: PersistedAuthState = {
      status: isValidStatus(parsed.status) ? parsed.status : 'unknown',
      cause: isValidCause(parsed.cause) ? parsed.cause : null,
      lastErrorAt:
        typeof parsed.lastErrorAt === 'string' ? parsed.lastErrorAt : null,
      lastOkAt: typeof parsed.lastOkAt === 'string' ? parsed.lastOkAt : null,
      lastAlertSentAt:
        typeof parsed.lastAlertSentAt === 'string'
          ? parsed.lastAlertSentAt
          : null,
      consecutiveFailures:
        typeof parsed.consecutiveFailures === 'number' &&
        Number.isFinite(parsed.consecutiveFailures) &&
        parsed.consecutiveFailures >= 0
          ? parsed.consecutiveFailures
          : 0,
    };
    cachedPath = statePath;
    cachedMtimeMs = mtimeMs;
    cachedState = normalized;
    return { ...normalized };
  } catch {
    cachedPath = statePath;
    cachedMtimeMs = null;
    cachedState = { ...EMPTY_STATE };
    return { ...EMPTY_STATE };
  }
};

const saveState = (statePath: string, state: PersistedAuthState): void => {
  cachedPath = statePath;
  cachedState = { ...state };
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    const tmpPath = `${statePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, statePath);
    cachedMtimeMs = fs.statSync(statePath).mtimeMs;
  } catch {
    // Best-effort persistence — never break proxy responses on fs errors.
  }
};

const escapeXml = (input: string): string =>
  input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export type ResendEmailClient = {
  emails: {
    send: (params: {
      from: string;
      to: string;
      subject: string;
      text: string;
      html: string;
    }) => Promise<{ data?: unknown; error?: { message?: string } | null }>;
  };
};

export const sendResendEmailWithClient = async (
  client: ResendEmailClient,
  payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
  },
): Promise<void> => {
  const result = await client.emails.send({
    from: 'SteamReveal <onboarding@resend.dev>',
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
  });
  if (result?.error) {
    throw new Error(
      `Resend API error: ${result.error.message ?? 'unknown error'}`,
    );
  }
};

const defaultSendEmail = async (payload: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> => {
  if (process.env.NODE_ENV === 'test') return;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    // eslint-disable-next-line no-console
    console.warn(
      '[gcAuthAlerts] RESEND_API_KEY not set — skipping expiry email alert.',
    );
    return;
  }
  const resend = new Resend(apiKey);
  await sendResendEmailWithClient(resend, payload);
};

const defaultSendWindowsToast = (payload: {
  title: string;
  body: string;
}): Promise<void> => {
  if (process.platform !== 'win32' || process.env.NODE_ENV === 'test') {
    return Promise.resolve();
  }

  const safeTitle = escapeXml(payload.title);
  const safeBody = escapeXml(payload.body);
  const psScript = [
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    `$xml = New-Object Windows.Data.Xml.Dom.XmlDocument`,
    `$xml.LoadXml('<toast><visual><binding template="ToastText02"><text id="1">${safeTitle}</text><text id="2">${safeBody}</text></binding></visual></toast>')`,
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${POWERSHELL_APP_ID}').Show($toast)`,
  ].join('; ');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encoded,
      ],
      { timeout: TOAST_TIMEOUT_MS },
      () => {
        // Best-effort: never reject on toast notification failures.
        resolve();
      },
    );
  });
};

const shouldSendAlert = (
  state: PersistedAuthState,
  nowMs: number,
  cooldownMs: number,
): boolean => {
  if (alertInFlight) return false;
  if (!state.lastAlertSentAt) return true;
  const lastMs = Date.parse(state.lastAlertSentAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= cooldownMs;
};

export const handleGcAuthFailure = async (
  authError: GamersClubAuthErrorInfo,
  steamId: string,
  deps?: GcAuthAlertDeps,
): Promise<{ alerted: boolean }> => {
  const statePath = resolveStatePath(deps?.statePath);
  const nowMs = (deps?.now ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const cooldownMs = resolveCooldownMs(deps?.cooldownMs);

  const state = loadState(statePath);
  const nextFailures = state.consecutiveFailures + 1;
  const willAlert = shouldSendAlert(state, nowMs, cooldownMs);

  const nextState: PersistedAuthState = {
    ...state,
    status: 'expired',
    cause: authError.cause,
    lastErrorAt: nowIso,
    consecutiveFailures: nextFailures,
    lastAlertSentAt: willAlert ? nowIso : state.lastAlertSentAt,
  };

  if (willAlert) {
    alertInFlight = true;
  }

  saveState(statePath, nextState);
  writeOpsLog('proxy-local', 'error', 'GamersClub auth failure', {
    steamId,
    cause: authError.cause,
    consecutiveFailures: nextFailures,
  });

  if (!willAlert) {
    return { alerted: false };
  }

  const recipient =
    process.env.GC_ALERT_EMAIL || process.env.FEEDBACK_RESEND_EMAIL || '';
  const sendEmail = deps?.sendEmail ?? defaultSendEmail;
  const sendToast = deps?.sendWindowsToast ?? defaultSendWindowsToast;

  const subject = `[SteamReveal] GamersClub cookies expirados (${authError.cause})`;
  const text = [
    `O proxy local da GamersClub recebeu HTTP 403 (${authError.cause}).`,
    `Detalhe: ${authError.message}`,
    `Timestamp: ${nowIso}`,
    '',
    'Para corrigir sem reiniciar o túnel nem a Vercel:',
    '1. Abra gamersclub.com.br logado no navegador e copie a tabela de cookies do DevTools.',
    '2. Rode: pnpm run gc:cookies',
  ].join('\n');
  const html = `<p>O proxy local da GamersClub recebeu <strong>HTTP 403</strong> (<code>${escapeXml(authError.cause)}</code>).</p><p>${escapeXml(authError.message)}</p><p>Timestamp: ${escapeXml(nowIso)}</p><ol><li>Abra <code>gamersclub.com.br</code> logado no navegador e copie os cookies no DevTools.</li><li>Rode: <code>pnpm run gc:cookies</code></li></ol>`;

  const toastPayload = {
    title: 'SteamReveal — GamersClub 403',
    body: `Cookies expirados (${authError.cause}). Copie do DevTools e rode: pnpm run gc:cookies`,
  };

  try {
    const tasks: Promise<unknown>[] = [
      sendToast(toastPayload).catch((err) => {
        // eslint-disable-next-line no-console
        console.error('[gcAuthAlerts] Windows toast failed:', err);
      }),
    ];

    if (recipient) {
      tasks.push(
        sendEmail({ to: recipient, subject, text, html }).catch((err) => {
          // eslint-disable-next-line no-console
          console.error('[gcAuthAlerts] Resend email failed:', err);
        }),
      );
    }

    await Promise.all(tasks);
  } finally {
    alertInFlight = false;
  }

  return { alerted: true };
};

export const recordGcAuthSuccess = (deps?: {
  statePath?: string;
  now?: () => number;
}): void => {
  const statePath = resolveStatePath(deps?.statePath);
  const nowIso = new Date((deps?.now ?? Date.now)()).toISOString();
  const state = loadState(statePath);
  saveState(statePath, {
    ...state,
    status: 'ok',
    cause: null,
    lastOkAt: nowIso,
    lastAlertSentAt: null,
    consecutiveFailures: 0,
  });
};

export const resetGcAuthState = (deps?: {
  statePath?: string;
  now?: () => number;
}): void => {
  const statePath = resolveStatePath(deps?.statePath);
  const nowIso = new Date((deps?.now ?? Date.now)()).toISOString();
  const state = loadState(statePath);
  saveState(statePath, {
    ...state,
    status: 'ok',
    cause: null,
    lastOkAt: nowIso,
    lastAlertSentAt: null,
    consecutiveFailures: 0,
  });
};

export const getGcAuthHealth = (deps?: {
  statePath?: string;
}): GcAuthHealth => {
  const statePath = resolveStatePath(deps?.statePath);
  const { status, cause, lastErrorAt, lastOkAt, consecutiveFailures } =
    loadState(statePath);
  return { status, cause, lastErrorAt, lastOkAt, consecutiveFailures };
};
