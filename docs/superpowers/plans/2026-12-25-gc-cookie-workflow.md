# GamersClub Cookie Hot-Reload, Import CLI & 403 Alerting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable zero-restart GamersClub cookie updates via `.env` hot-reload and a one-command clipboard CLI (`pnpm run gc:cookies`), while propagating live HTTP `403` auth failures from `proxy-local` and firing cooldown-gated Resend email + Windows toast + ops-log alerts.

**Architecture:** Keep `.env` as the single source of truth for `GAMERSCLUB_*` credentials, checked lazily via `statSync().mtimeMs` before each live scrape in `src/proxy-local/`. Classify upstream `403` responses into `session_expired` vs `cloudflare_challenge` vs `forbidden`, surface them on scraper results so `proxy-local` returns HTTP `403` on live auth failures (preserving stale-cache `200` hits and existing downstream contracts in `getGamersClubName` and `gamersClubBan`), and persist non-secret alert cooldown state in `.data/gc-auth-state.json`.

**Tech Stack:** TypeScript (strict, Airbnb ESLint + Prettier), Express 5, Axios, Cheerio, Resend (`resend` already installed), Jest (`@jest-environment node`), PowerShell WinRT toast / `Get-Clipboard` (Windows built-ins, zero new npm dependencies).

**Spec:** `docs/superpowers/specs/2026-12-25-gc-cookie-workflow-design.md`

## Global Constraints

- **Zero new npm dependencies** — reuse installed `resend`, `axios`, `cheerio`, `express`, and built-in Node/PowerShell tools.
- **Relative imports only** in `src/proxy-local/**` and `scripts/**` (`ts-node` does not resolve `@/` aliases).
- **Jest environment**: every test under `src/proxy-local/` and `scripts/` must start with `/** @jest-environment node */`.
- **No secret leakage**: never log, print, write to `.data/gc-auth-state.json`, include in `/health`, or include in emails/toasts any value of `GAMERSCLUB_SESSION_COOKIE`, `GAMERSCLUB_CF_CLEARANCE`, or `RESEND_API_KEY`.
- **Test isolation**: under `NODE_ENV=test`, never read/modify the repo's real `.env` or `.data/` files and never send real Resend emails or Windows toasts unless explicitly overridden via injected paths/deps.
- **Git boundary (standing user order)**: do NOT run `git commit`, `git push`, or any history-mutating git command; leave verified changes uncommitted for user review.
- **Verify order**: `pnpm run lint`, then `pnpm test`, then `pnpm exec tsc --noEmit`.

## Review Focus

1. **DevTools clipboard quirks (BOM, CRLF, duplicate cookie rows, extra columns)** — `parseGcCookies` must strip UTF-8 BOM and CRLF, pick valid `.gamersclub.com.br` / last valid `gclubsess` and `cf_clearance`, extract optional ISO `sessionExpiresAt`, and reject values containing whitespace, quotes, semicolons, or control chars (tested in Task 1).
2. **`.env` preservation and injection guard** — `updateEnvKeys` must preserve comments, unrelated secrets, and existing CRLF/LF line endings, reject `\r`/`\n` in values, write atomically via `tmp + rename`, and `getGamersClubCredentials` must fall back cleanly to `process.env` if `.env` is absent or unreadable (tested in Task 2).
3. **Cloudflare `403` vs GamersClub session `403` vs non-403 errors** — a `403` with `x-env-gc: Cluster` (even when `server: cloudflare` is also present) must classify as `session_expired`, a `403` with `cf-mitigated: challenge` or `"Just a moment"` HTML must classify as `cloudflare_challenge`, and `500`/network errors must NOT produce `authError` or trigger HTTP `403` / auth alerts (tested in Task 3).
4. **Concurrent `403` storm + PM2 restart cooldown persistence** — simultaneous `403` responses (e.g., 10 friend cards loading at once) must fire Resend email and Windows toast **at most once** per 12h cooldown window, persist `lastAlertSentAt` to `.data/gc-auth-state.json` across restarts, and reset immediately upon recovery or cookie reload (tested in Task 4).
5. **Stale cache hit during an active `403` outage** — for a player present in `gcNameCache.data.json` with a stale entry, `GET /api/gamersclub/:steamId` (without `includeBan=true`) must still respond HTTP `200` with the cached name while triggering `handleGcAuthFailure`, whereas a cache miss or `?includeBan=true` must respond HTTP `403` (tested in Task 5).

---

## File Map

- Create: `src/proxy-local/utils/parseGcCookies.ts` + `src/proxy-local/utils/parseGcCookies.test.ts`
- Create: `src/proxy-local/utils/gcCredentials.ts` + `src/proxy-local/utils/gcCredentials.test.ts`
- Create: `src/proxy-local/utils/gcAuthError.ts` + `src/proxy-local/utils/gcAuthError.test.ts`
- Create: `src/proxy-local/utils/gcAuthAlerts.ts` + `src/proxy-local/utils/gcAuthAlerts.test.ts`
- Create: `src/proxy-local/app.ts` + `src/proxy-local/app.test.ts`
- Create: `scripts/update-gc-cookies.ts` + `scripts/update-gc-cookies.test.ts`
- Modify: `src/proxy-local/utils/scrapeGamersClubName.ts` + `src/proxy-local/utils/scrapeGamersClubName.test.ts`
- Modify: `src/proxy-local/server.ts`
- Modify: `src/app/api/getGamersClubName/route.test.ts`
- Modify: `package.json`, `.env.example`, `GAMERSCLUB_PROXY.md`

---

### Task 1: DevTools & Header Cookie Parser

**Files:**
- Create: `src/proxy-local/utils/parseGcCookies.ts`
- Test: `src/proxy-local/utils/parseGcCookies.test.ts`

**Interfaces:**
- Consumes: none (pure module).
- Produces:
  ```ts
  export type ParsedGcCookies = {
    sessionCookie: string;
    cfClearance: string;
    sessionExpiresAt: string | null;
  };
  export type ParseGcCookiesResult =
    | { ok: true; cookies: ParsedGcCookies }
    | { ok: false; error: string };
  export const parseGcCookies = (raw: string): ParseGcCookiesResult;
  ```

- [ ] **Step 1: Write failing tests in `src/proxy-local/utils/parseGcCookies.test.ts`**

Add `/** @jest-environment node */` docblock and tests covering:
- Edge/Chrome DevTools TSV (with UTF-8 BOM `\uFEFF`, `\r\n`, other cookies like `i18next`/`gcid:accessToken`, `gclubsess` with ISO expiry in col 5, and `cf_clearance`) → `{ ok: true, cookies: { sessionCookie, cfClearance, sessionExpiresAt } }`.
- Duplicate `gclubsess` rows in TSV (e.g., an empty/other-domain row and a valid `.gamersclub.com.br` row) → picks the valid `.gamersclub.com.br` value.
- `Cookie:` header format (`Cookie: language=pt-br; gclubsess=abc123; cf_clearance=xyz_789`) → `{ ok: true, cookies: { sessionCookie: 'abc123', cfClearance: 'xyz_789', sessionExpiresAt: null } }`.
- `.env` / `KEY=VALUE` lines (`GAMERSCLUB_SESSION_COOKIE="abc123"\nGAMERSCLUB_CF_CLEARANCE="xyz_789"` or `gclubsess=abc123`) → `{ ok: true, ... }`.
- Missing `gclubsess`, missing `cf_clearance`, or empty input → `{ ok: false, error }` naming the missing cookie(s).
- Value containing whitespace, semicolon, quote, or control char → `{ ok: false, error }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/parseGcCookies.test.ts`
Expected: FAIL (`Cannot find module './parseGcCookies'`).

- [ ] **Step 3: Implement `parseGcCookies` in `src/proxy-local/utils/parseGcCookies.ts`**

Strip leading `\uFEFF`, support 3 formats in order:
1. Tab-separated lines (`line.includes('\t')`): columns `[name, value, domain?, _path?, expires?]`; match `gclubsess` and `cf_clearance` (preferring `.gamersclub.com.br` / `gamersclub.com.br` if multiple rows exist; parse `expires` via `Date.parse` into ISO string if finite).
2. Semicolon-separated cookie string (stripping optional leading `Cookie:` prefix).
3. `KEY=VALUE` lines supporting `gclubsess`/`cf_clearance` and `GAMERSCLUB_SESSION_COOKIE`/`GAMERSCLUB_CF_CLEARANCE` (stripping surrounding quotes).

Validate both extracted values against `/^[^\s;"'\u0000-\u001f\u007f]+$/`. Return `{ ok: false, error }` naming any missing or malformed field without echoing the value.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/parseGcCookies.test.ts`
Expected: PASS (all cases green).

---

### Task 2: Hot-Reloadable `.env` Credentials & Atomic Updater

**Files:**
- Create: `src/proxy-local/utils/gcCredentials.ts`
- Test: `src/proxy-local/utils/gcCredentials.test.ts`

**Interfaces:**
- Consumes: `parseEnvFile` from `../../lib/env`.
- Produces:
  ```ts
  export const DEFAULT_GAMERSCLUB_USER_AGENT: string;
  export type GamersClubCredentials = {
    sessionCookie: string | undefined;
    cfClearance: string | undefined;
    userAgent: string;
    reloaded: boolean;
  };
  export const getGamersClubCredentials = (options?: {
    envPath?: string;
  }): GamersClubCredentials;
  export const setOnCredentialsReloaded = (
    cb: (() => void) | null,
  ): void;
  export const updateEnvKeys = (
    envPath: string,
    updates: Partial<Record<string, string>>,
  ): void;
  export const resetCredentialsState = (): void;
  ```

- [ ] **Step 1: Write failing tests in `src/proxy-local/utils/gcCredentials.test.ts`**

Add `/** @jest-environment node */` docblock using an isolated `fs.mkdtempSync` directory (cleaned up in `afterEach`). Test:
- When `envPath` is omitted under `NODE_ENV=test`, reads `process.env.GAMERSCLUB_*` without touching disk (`reloaded: false`) and defaults `userAgent` to `DEFAULT_GAMERSCLUB_USER_AGENT`.
- When `envPath` points to a temp `.env`, first call loads `GAMERSCLUB_SESSION_COOKIE`, `GAMERSCLUB_CF_CLEARANCE`, `GAMERSCLUB_USER_AGENT` and returns `reloaded: true`; second call with unchanged `mtimeMs` returns `reloaded: false` without re-reading.
- After rewriting the temp `.env` (with bumped mtime via `fs.utimesSync`), next `getGamersClubCredentials({ envPath })` picks up the new values, returns `reloaded: true`, and invokes the `setOnCredentialsReloaded` callback.
- When `envPath` does not exist, falls back gracefully to `process.env` without throwing.
- `updateEnvKeys` replaces existing keys in place while preserving comments, unrelated keys (`STEAM_API_KEY`, `LOCAL_PROXY_URL`), and original `\r\n` vs `\n` line endings; appends keys that did not exist yet; leaves no `.tmp-*` file behind.
- `updateEnvKeys` throws an error and does NOT modify `.env` if any value contains `\r` or `\n`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcCredentials.test.ts`
Expected: FAIL (`Cannot find module './gcCredentials'`).

- [ ] **Step 3: Implement `src/proxy-local/utils/gcCredentials.ts`**

Move `DEFAULT_GAMERSCLUB_USER_AGENT` constant here (re-exported by `scrapeGamersClubName.ts` in Task 3 so existing imports stay intact).
- `getGamersClubCredentials`:
  - Only check disk when `options?.envPath` is provided OR `process.env.NODE_ENV !== 'test'`.
  - Resolve `envPath = options?.envPath ?? path.resolve(process.cwd(), '.env')`.
  - Compare `stat.mtimeMs` against cached `lastMtimeMs` for that `envPath`. On change, parse via `parseEnvFile`, apply ONLY `GAMERSCLUB_SESSION_COOKIE`, `GAMERSCLUB_CF_CLEARANCE`, `GAMERSCLUB_USER_AGENT` (stored in module cache AND synced to `process.env` for those keys if present in file), and fire `onCredentialsReloaded?.()` (swallowing callback errors).
- `updateEnvKeys`:
  - Validate every key (`/^[A-Z0-9_]+$/`) and every value (reject `/[\r\n]/`).
  - Escape `\` and `"` inside double-quoted values.
  - Detect EOL (`content.includes('\r\n') ? '\r\n' : '\n'`), update lines matching `^KEY=.*$`, append missing keys, write to `${envPath}.tmp-${process.pid}` (`mode: 0o600`), then `fs.renameSync`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcCredentials.test.ts`
Expected: PASS (all cases green).

---

### Task 3: Auth Error Classification & Scraper Propagation

**Files:**
- Create: `src/proxy-local/utils/gcAuthError.ts`
- Test: `src/proxy-local/utils/gcAuthError.test.ts`
- Modify: `src/proxy-local/utils/scrapeGamersClubName.ts`
- Modify: `src/proxy-local/utils/scrapeGamersClubName.test.ts`

**Interfaces:**
- Consumes: `getGamersClubCredentials`, `DEFAULT_GAMERSCLUB_USER_AGENT` from `./gcCredentials`.
- Produces:
  ```ts
  // src/proxy-local/utils/gcAuthError.ts
  export type GamersClubAuthCause =
    | 'missing_credentials'
    | 'session_expired'
    | 'cloudflare_challenge'
    | 'forbidden';

  export type GamersClubAuthErrorInfo = {
    cause: GamersClubAuthCause;
    message: string;
  };

  export class GamersClubAuthError extends Error {
    readonly causeKind: GamersClubAuthCause;
    readonly statusCode = 403;
    constructor(causeKind: GamersClubAuthCause, message?: string);
  }

  export const classifyGamersClub403 = (
    error: unknown,
  ): GamersClubAuthCause | null;
  export const describeAuthCause = (cause: GamersClubAuthCause): string;
  ```
  And in `src/proxy-local/utils/scrapeGamersClubName.ts`:
  ```ts
  export type GamersClubProfile = {
    name: string | null;
    banned: boolean;
    banReason: string | null;
    sessions: number | null;
    authError?: GamersClubAuthErrorInfo;
  };

  export type GamersClubNameResult = {
    name: string | null;
    notFound: boolean;
    authError?: GamersClubAuthErrorInfo;
    liveScraped?: boolean;
  };
  ```
  *(Re-export `DEFAULT_GAMERSCLUB_USER_AGENT` from `./gcCredentials` so existing callers/tests keep working.)*

- [ ] **Step 1: Write failing tests in `src/proxy-local/utils/gcAuthError.test.ts`**

Add `/** @jest-environment node */` docblock and test `classifyGamersClub403`:
- Axios 403 with `headers: { 'x-env-gc': 'Cluster', server: 'cloudflare', 'content-type': 'application/json; charset=UTF-8' }` → `'session_expired'`.
- Axios 403 with `headers: { 'cf-mitigated': 'challenge', server: 'cloudflare' }` → `'cloudflare_challenge'`.
- Axios 403 with HTML body containing `<title>Just a moment...</title>` and no `cf-mitigated` → `'cloudflare_challenge'`.
- Axios 403 with empty headers/body → `'forbidden'`.
- Axios 500, 429, 404, or non-Axios `Error('ETIMEDOUT')` → `null`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcAuthError.test.ts`
Expected: FAIL (`Cannot find module './gcAuthError'`).

- [ ] **Step 3: Implement `src/proxy-local/utils/gcAuthError.ts`**

Inspect axios error shape via `axios.isAxiosError(error)` and `error.response?.status === 403`. Normalize header keys to lowercase. Check `cf-mitigated` / HTML `"Just a moment"` / `cf-challenge` first, then `x-env-gc` or `content-type` containing `application/json`, else `'forbidden'`. Provide concise Portuguese/English operator guidance in `describeAuthCause` (never referencing actual secret values).

- [ ] **Step 4: Run `gcAuthError.test.ts` to verify it passes**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcAuthError.test.ts`
Expected: PASS.

- [ ] **Step 5: Add failing propagation tests in `src/proxy-local/utils/scrapeGamersClubName.test.ts`**

Add tests for:
- `scrapeGamersClubNameWithStatus` on cache miss + 403 (`x-env-gc: Cluster`) returns `{ name: null, notFound: false, authError: { cause: 'session_expired', message: expect.any(String) } }`.
- `scrapeGamersClubNameWithStatus` on stale cache hit + 403 (`cf-mitigated: challenge`) still returns `{ name: 'Old Nickname', notFound: false, authError: { cause: 'cloudflare_challenge', message: expect.any(String) } }`.
- `scrapeGamersClubNameWithStatus` on successful live scrape sets `liveScraped: true` and `authError: undefined`.
- `scrapeGamersClubBan` on 403 (`x-env-gc: Cluster`) returns `{ name: null, banned: false, banReason: null, sessions: null, authError: { cause: 'session_expired', message: expect.any(String) } }`.
- `scrapeGamersClubBan` on 500 / network error returns `{ name: null, banned: false, banReason: null, sessions: null }` with `authError` undefined (NOT an auth error).
- `scrapeGamersClubNameWithStatus` on missing cookie sets `authError.cause === 'missing_credentials'`.
- Update the existing final `scrapeGamersClubBan` test (`'is best-effort and returns not-banned on scrape errors'`) so its `toEqual` expects `authError` on 403 (or add a dedicated 500 case alongside).

- [ ] **Step 6: Run `scrapeGamersClubName.test.ts` to verify new assertions fail**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/scrapeGamersClubName.test.ts`
Expected: FAIL on the new `authError` / `liveScraped` expectations.

- [ ] **Step 7: Update `src/proxy-local/utils/scrapeGamersClubName.ts`**

- Replace direct `process.env` reads in `getCookieHeader` / `getUserAgent` with `getGamersClubCredentials()`.
- Throw `GamersClubAuthError('missing_credentials', ...)` when `sessionCookie` or `cfClearance` is missing.
- In `scrapeGamersClubProfile`, wrap axios calls so any `classifyGamersClub403(error)` throws `new GamersClubAuthError(cause, describeAuthCause(cause))`.
- Update `describeScrapeError` to use `GamersClubAuthError` / `classifyGamersClub403`.
- In `scrapeGamersClubNameWithStatus`: attach `liveScraped: true` on successful live scrape; on `GamersClubAuthError` in `catch`, attach `authError: { cause: error.causeKind, message: error.message }` (both when falling back to stale `cached` AND when returning `{ name: null, notFound: false }`).
- In `scrapeGamersClubBan`: on `GamersClubAuthError` in `catch`, return `{ name: null, banned: false, banReason: null, sessions: null, authError: { cause: error.causeKind, message: error.message } }`.

- [ ] **Step 8: Run `scrapeGamersClubName.test.ts` to verify it passes**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/scrapeGamersClubName.test.ts`
Expected: PASS (all cases green).

---

### Task 4: Reactive Auth Alerts & Persistent Cooldown State

**Files:**
- Create: `src/proxy-local/utils/gcAuthAlerts.ts`
- Test: `src/proxy-local/utils/gcAuthAlerts.test.ts`

**Interfaces:**
- Consumes: `GamersClubAuthCause`, `GamersClubAuthErrorInfo` from `./gcAuthError`; `writeOpsLog` from `../../lib/opsLog`; `Resend` from `resend`.
- Produces:
  ```ts
  export type GcAuthHealth = {
    status: 'ok' | 'expired' | 'unknown';
    cause: GamersClubAuthCause | null;
    lastErrorAt: string | null;
    lastOkAt: string | null;
    consecutiveFailures: number;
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

  export const handleGcAuthFailure = async (
    authError: GamersClubAuthErrorInfo,
    steamId: string,
    deps?: GcAuthAlertDeps,
  ): Promise<{ alerted: boolean }>;

  export const recordGcAuthSuccess = (deps?: {
    statePath?: string;
    now?: () => number;
  }): void;

  export const resetGcAuthState = (deps?: {
    statePath?: string;
    now?: () => number;
  }): void;

  export const getGcAuthHealth = (deps?: {
    statePath?: string;
  }): GcAuthHealth;

  export const clearAuthStateCacheForTests = (): void;
  ```

- [ ] **Step 1: Write failing tests in `src/proxy-local/utils/gcAuthAlerts.test.ts`**

Add `/** @jest-environment node */` docblock using a temp `statePath` in `fs.mkdtempSync` and injected mock `sendEmail` + `sendWindowsToast`. Test:
- First `handleGcAuthFailure` logs to `writeOpsLog('proxy-local', 'error', ...)`, persists `status: 'expired'` + `lastAlertSentAt` to `statePath`, fires BOTH `sendEmail` (to `GC_ALERT_EMAIL || FEEDBACK_RESEND_EMAIL`) AND `sendWindowsToast`, and returns `{ alerted: true }`.
- Second `handleGcAuthFailure` within the 12h cooldown increments `consecutiveFailures`, still calls `writeOpsLog`, does NOT fire `sendEmail` or `sendWindowsToast`, and returns `{ alerted: false }`.
- Concurrent storm (`Promise.all` of 5 simultaneous `handleGcAuthFailure` calls) fires `sendEmail` and `sendWindowsToast` **exact once** (`toHaveBeenCalledTimes(1)`).
- After simulating PM2 restart (`clearAuthStateCacheForTests()`), a failure still inside the 12h window reads `lastAlertSentAt` from disk and does NOT re-alert; once `now()` advances past `12h`, it alerts again.
- `recordGcAuthSuccess` (and `resetGcAuthState`) sets `status: 'ok'`, `cause: null`, `consecutiveFailures: 0`, clears `lastAlertSentAt`, so a subsequent failure alerts immediately.
- If `sendEmail` throws AND `sendWindowsToast` throws, `handleGcAuthFailure` still resolves cleanly without throwing.
- Neither the state file on disk nor the email/toast payload ever contains `GAMERSCLUB_SESSION_COOKIE`, `GAMERSCLUB_CF_CLEARANCE`, or `RESEND_API_KEY`.
- `getGcAuthHealth` returns `{ status: 'unknown', cause: null, lastErrorAt: null, lastOkAt: null, consecutiveFailures: 0 }` when no state file exists yet.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcAuthAlerts.test.ts`
Expected: FAIL (`Cannot find module './gcAuthAlerts'`).

- [ ] **Step 3: Implement `src/proxy-local/utils/gcAuthAlerts.ts`**

- Default state path: `process.env.GC_AUTH_STATE_PATH || path.resolve(process.cwd(), '.data', 'gc-auth-state.json')`.
- Default cooldown: `parseInt(process.env.GC_ALERT_COOLDOWN_MS, 10)` if positive integer, else `12 * 60 * 60 * 1000`.
- Atomic JSON persistence (`mkdirSync(..., { recursive: true, mode: 0o700 })`, `writeFileSync(tmp, ..., { mode: 0o600 })`, `renameSync`), swallowing disk errors best-effort like `opsLog.ts`.
- Synchronous `alertInFlight` latch checked/set before any `await` so concurrent 403s deduplicate reliably.
- Default `sendEmail`: skips if `NODE_ENV === 'test'` or `!RESEND_API_KEY` or `!(GC_ALERT_EMAIL || FEEDBACK_RESEND_EMAIL)`; otherwise uses `new Resend(apiKey).emails.send({ from: 'SteamReveal <onboarding@resend.dev>', to, subject, text, html })` with clear copy instructing `pnpm run gc:cookies`.
- Default `sendWindowsToast`: skips if `process.platform !== 'win32'` or `NODE_ENV === 'test'`; spawns `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand <utf16le-base64>` running WinRT `Windows.UI.Notifications.ToastNotificationManager` XML with XML-escaped static title/body and a 5s timeout (using `-EncodedCommand` avoids shell quoting/injection issues completely).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test -- --runTestsByPath src/proxy-local/utils/gcAuthAlerts.test.ts`
Expected: PASS (all cases green).

---

### Task 5: Express App Extraction, HTTP 403 Propagation & `/health` Auth Status

**Files:**
- Create: `src/proxy-local/app.ts`
- Modify: `src/proxy-local/server.ts`
- Test: `src/proxy-local/app.test.ts`
- Modify: `src/app/api/getGamersClubName/route.test.ts`

**Interfaces:**
- Consumes: `scrapeGamersClubBan`, `scrapeGamersClubNameWithStatus` from `./utils/scrapeGamersClubName`; `handleGcAuthFailure`, `recordGcAuthSuccess`, `getGcAuthHealth`, `resetGcAuthState` from `./utils/gcAuthAlerts`; `setOnCredentialsReloaded` from `./utils/gcCredentials`.
- Produces:
  ```ts
  // src/proxy-local/app.ts
  export const createProxyApp = (): express.Express;
  ```
  HTTP contract on `GET /api/gamersclub/:steamId`:
  - Live auth failure on `?includeBan=true` or cache-miss name lookup → **HTTP 403** `{ error: 'GamersClub authentication expired', code: 'GC_AUTH_EXPIRED', cause }`.
  - Stale cache hit during auth failure (no `includeBan`) → **HTTP 200** with cached `{ steamId, name, notFound, banned: false, banReason: null, sessions: null }` while still invoking `handleGcAuthFailure`.
  - `GET /health` → **HTTP 200** `{ status: 'ok', auth: GcAuthHealth }`.

- [ ] **Step 1: Write failing tests in `src/proxy-local/app.test.ts`**

Add `/** @jest-environment node */` docblock. Start `createProxyApp()` on an ephemeral port (`server.listen(0)`) with mocked `scrapeGamersClubName`, `gcAuthAlerts`, and `writeOpsLog`, and test with `axios` (`validateStatus: () => true`):
- Invalid `steamId` → HTTP `400`.
- `?includeBan=true` when `scrapeGamersClubBan` returns `authError` (`session_expired`) → HTTP `403`, body `{ error: 'GamersClub authentication expired', code: 'GC_AUTH_EXPIRED', cause: 'session_expired' }`, calls `handleGcAuthFailure` once, does NOT call `recordGcAuthSuccess`.
- `?includeBan=true` on success → HTTP `200`, calls `recordGcAuthSuccess`.
- Name lookup (cache miss) when `scrapeGamersClubNameWithStatus` returns `{ name: null, notFound: false, authError }` → HTTP `403` with `code: 'GC_AUTH_EXPIRED'`, calls `handleGcAuthFailure`.
- Name lookup (stale cache hit) when `scrapeGamersClubNameWithStatus` returns `{ name: 'CachedName', notFound: false, authError }` → HTTP `200` with `name: 'CachedName'`, AND still calls `handleGcAuthFailure`.
- Name lookup on live success (`liveScraped: true`) → HTTP `200`, calls `recordGcAuthSuccess`.
- Name lookup on fresh cache hit (`liveScraped` falsy, no `authError`) → HTTP `200`, does NOT call `recordGcAuthSuccess` (a cache hit does not prove cookies are valid!).
- `GET /health` → HTTP `200` `{ status: 'ok', auth: { status: ..., cause: ..., lastErrorAt: ..., lastOkAt: ..., consecutiveFailures: ... } }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath src/proxy-local/app.test.ts`
Expected: FAIL (`Cannot find module './app'`).

- [ ] **Step 3: Implement `src/proxy-local/app.ts` and simplify `src/proxy-local/server.ts`**

- Move Express route registration from `server.ts` into `createProxyApp()` in `src/proxy-local/app.ts`, implementing the exact HTTP 403 / stale-200 / `handleGcAuthFailure` / `recordGcAuthSuccess` / `/health` rules above. Call `handleGcAuthFailure(...).catch(() => {})` fire-and-forget so slow email/toast I/O never delays the HTTP 403 response to Vercel!
- Keep `src/proxy-local/server.ts` as the standalone entrypoint: `loadEnv()`, `installCrashHandlers('proxy-local')`, `setOnCredentialsReloaded(() => resetGcAuthState())`, `createProxyApp().listen(...)`.

- [ ] **Step 4: Add explicit HTTP 403 downstream test in `src/app/api/getGamersClubName/route.test.ts`**

Add one test verifying that when `axios.get` rejects with a `403` AxiosError (`{ isAxiosError: true, response: { status: 403, data: { code: 'GC_AUTH_EXPIRED' } } }`), `POST /api/getGamersClubName` responds HTTP `200` with `{ steamId, gcName: null, notFound: false, unavailable: true }`.

- [ ] **Step 5: Run proxy + downstream route tests**

Run: `pnpm test -- --runTestsByPath src/proxy-local/app.test.ts src/app/api/getGamersClubName/route.test.ts src/app/api/getCheaterProbability/utils/platformBanMethod/utils/gamersClubBan.test.ts`
Expected: PASS (all green).

---

### Task 6: One-Command Cookie Import CLI, Docs & Full Verification

**Files:**
- Create: `scripts/update-gc-cookies.ts`
- Test: `scripts/update-gc-cookies.test.ts`
- Modify: `package.json`
- Modify: `.env.example`
- Modify: `GAMERSCLUB_PROXY.md`

**Interfaces:**
- Consumes: `parseGcCookies` from `../src/proxy-local/utils/parseGcCookies`; `updateEnvKeys`, `DEFAULT_GAMERSCLUB_USER_AGENT` from `../src/proxy-local/utils/gcCredentials`; `classifyGamersClub403`, `describeAuthCause` from `../src/proxy-local/utils/gcAuthError`; `resetGcAuthState` from `../src/proxy-local/utils/gcAuthAlerts`; `loadEnv` from `../src/lib/env`.
- Produces:
  ```ts
  // scripts/update-gc-cookies.ts
  export type UpdateGcCookiesArgs = {
    file?: string;
    deleteFile?: boolean;
    stdin?: boolean;
    userAgent?: string;
    skipVerify?: boolean;
  };
  export const parseCliArgs = (argv: string[]): UpdateGcCookiesArgs;
  export const runUpdateGcCookies = async (
    args: UpdateGcCookiesArgs,
    deps?: {
      envPath?: string;
      statePath?: string;
      readClipboard?: () => string;
      readStdin?: () => string;
      verifyCookies?: (params: {
        sessionCookie: string;
        cfClearance: string;
        userAgent: string;
        steamId: string;
      }) => Promise<{ ok: true; playerName: string | null } | { ok: false; reason: string }>;
      log?: (msg: string) => void;
      error?: (msg: string) => void;
    },
  ): Promise<number>; // exit code 0 or 1
  ```
  Package script in `package.json`:
  ```json
  "gc:cookies": "ts-node -O \"{\\\"module\\\": \\\"commonjs\\\"}\" scripts/update-gc-cookies.ts"
  ```

- [ ] **Step 1: Write failing tests in `scripts/update-gc-cookies.test.ts`**

Add `/** @jest-environment node */` docblock using a temp `.env` + temp `statePath` (`fs.mkdtempSync`). Test:
- `parseCliArgs` parses `--file path`, `--delete-file`, `--stdin`, `--ua "CustomUA"`, `--skip-verify`.
- Happy path from clipboard: parses DevTools TSV, runs `verifyCookies`, writes `GAMERSCLUB_SESSION_COOKIE` and `GAMERSCLUB_CF_CLEARANCE` to temp `.env`, resets auth state, returns exit code `0`, and output logs contain player name + lengths but **never** contain the raw cookie values.
- Failed live verification (`verifyCookies` returns `{ ok: false, reason: '...' }`): refuses to modify `.env` (original values preserved), returns exit code `1`.
- `--skip-verify`: skips `verifyCookies` and updates `.env` directly, returns `0`.
- `--ua "Edge/153"`: also writes `GAMERSCLUB_USER_AGENT` to `.env`.
- `--file <tmp> --delete-file`: reads file, updates `.env`, deletes `<tmp>` ONLY on success (keeps `<tmp>` if verification fails).
- Invalid clipboard text (missing `cf_clearance`): does not touch `.env`, returns `1`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test -- --runTestsByPath scripts/update-gc-cookies.test.ts`
Expected: FAIL (`Cannot find module './update-gc-cookies'`).

- [ ] **Step 3: Implement `scripts/update-gc-cookies.ts` and add `gc:cookies` to `package.json`**

- Guard `main()` behind `if (require.main === module)` so importing in Jest never executes CLI side effects.
- Default `readClipboard`: on `win32`, `execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8', timeout: 5000 })`; on `darwin`, `pbpaste`; else `xclip -o -selection clipboard`.
- Default `verifyCookies`: performs a single live `/buscar` + `/player/...` GET using `axios` with the candidate cookies + effective UA (`args.userAgent ?? process.env.GAMERSCLUB_USER_AGENT ?? DEFAULT_GAMERSCLUB_USER_AGENT`) against `GC_SMOKE_ACTIVE_STEAM_ID` (if unset, logs a warning and skips live check). Classifies any 403 with `classifyGamersClub403` + `describeAuthCause`.
- Never log raw cookie values anywhere.
- Add `"gc:cookies"` script to `package.json`.

- [ ] **Step 4: Run CLI tests**

Run: `pnpm test -- --runTestsByPath scripts/update-gc-cookies.test.ts`
Expected: PASS (all green).

- [ ] **Step 5: Update `.env.example` and `GAMERSCLUB_PROXY.md`**

- In `.env.example`: document optional `GC_ALERT_EMAIL` (defaults to `FEEDBACK_RESEND_EMAIL`) and `GC_ALERT_COOLDOWN_MS` (defaults to `43200000` / 12h) right below `GAMERSCLUB_USER_AGENT`.
- In `GAMERSCLUB_PROXY.md`: add a short section documenting `pnpm run gc:cookies` (clipboard / `--file` / `--ua`), zero-restart `.env` hot-reload, HTTP `403` propagation, `/health` `auth` status, and Resend + Windows toast alerting.

- [ ] **Step 6: Full verification gate**

Run:
1. `pnpm run lint` → Expected: 0 errors, 0 warnings.
2. `pnpm test` → Expected: full Jest suite PASS.
3. `pnpm exec tsc --noEmit` → Expected: exit 0, 0 type errors.
*(Do NOT run `git commit` or `git push` per standing user order.)*
