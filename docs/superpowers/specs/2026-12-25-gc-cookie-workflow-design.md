# GamersClub Cookie Hot-Reload, Import CLI & 403 Alerting Design

**Date:** 2026-12-25
**Status:** Draft (pending user approval)
**Scope:** Local GamersClub proxy (`src/proxy-local/`) and local operator CLI (`scripts/`). No Vercel route code changes required; existing downstream contracts in `getGamersClubName` and `gamersClubBan` already handle proxy `403` responses.

---

## 1. Intent & Why

GamersClub has no public API and blocks cloud IPs (including Vercel), so SteamReveal runs a local Express proxy (`src/proxy-local/server.ts`) behind a Cloudflare Tunnel (`osint-tunnel` in PM2). Every live GamersClub lookup requires two cookies from a real browser session on the same machine/IP (`gclubsess` — expires ~7 days — and `cf_clearance` — bound to IP + exact `User-Agent`).

Today, this setup fails in two painful ways:

1. **Silent 18-day outages**: `scrapeGamersClubNameWithStatus` and `scrapeGamersClubBan` catch HTTP `403` errors and return normal "empty" objects, so `server.ts` responds **HTTP 200** with `{ name: null, banned: false }`. As a result:
   - `server.ts`'s `catch` block (`writeOpsLog`) never executes — zero entries reach `.data/logs/errors.log`.
   - `gamersClubBan.ts` sees HTTP `200` with boolean `banned: false`, marks `checked: true`, and `useCheaterProbability.ts` caches that unverified "clean" verdict in `homeCache`.
   - `getGamersClubName/route.ts` sees HTTP `200` and reports `unavailable: false`, keeping the GC Name sign-in upsell visible even while the scraper is dead.
2. **High-friction weekly renewal**: updating cookies required manually editing `.env`, restarting `osint-tunnel` (which kills `cloudflared` and rotates the `*.trycloudflare.com` URL), updating `LOCAL_PROXY_URL` on Vercel, and redeploying production.

This design eliminates both problems while respecting GamersClub/Cloudflare boundaries (the operator still obtains cookies from their own logged-in browser session; nothing automates or bypasses Cloudflare challenges).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Hot-reload without restarting `osint-tunnel` or touching Vercel**: when `.env` changes on disk, the running `proxy-local` process picks up the new `GAMERSCLUB_SESSION_COOKIE`, `GAMERSCLUB_CF_CLEARANCE`, and `GAMERSCLUB_USER_AGENT` before the next live scrape.
- **One-command cookie import (`pnpm run gc:cookies`)**: parses cookies directly from the Windows clipboard (DevTools Cookies table TSV — the exact format copied from Edge/Chrome Application → Cookies — or a `Cookie:` header string, or `--file <path>`), verifies them live against `GC_SMOKE_ACTIVE_STEAM_ID` before saving, and updates `.env` atomically.
- **Accurate 403 detection & propagation**: distinguish GamersClub session expiry (`x-env-gc` header / JSON 403) from Cloudflare edge challenges (`cf-mitigated: challenge` / HTML 403), return HTTP `403` from `GET /api/gamersclub/:steamId` on live auth failures (while preserving cache hits for already-cached players), and surface auth state on `GET /health`.
- **Reactive multi-channel expiry alerts**: on a live `403` (reactive only — no periodic polling), emit durable ops logs (`writeOpsLog('proxy-local', 'error', ...)`), send a rate-limited email via Resend (`RESEND_API_KEY` + `FEEDBACK_RESEND_EMAIL`), and show a native Windows toast notification. Cooldown persists across PM2 restarts and resets upon recovery (first successful live scrape or successful `gc:cookies` update).

### Non-Goals
- Automating browser login or solving/bypassing Cloudflare Turnstile / Managed Challenges.
- Periodic background health probes (explicitly rejected by owner: alert reactively on `403` only).
- Migrating `cloudflared` from quick-tunnel to a named Cloudflare tunnel (orthogonal ops choice).
- Changing Vercel route logic (already compatible with proxy HTTP `403`; only unit-test verification if helpful).

### Anti-Goals
- Never leak `gclubsess`, `cf_clearance`, `RESEND_API_KEY`, or other `.env` values to logs, HTTP responses, `/health`, `.data/gc-auth-state.json`, emails, or toast messages.
- Never break existing cache hits in `gcNameCache.data.json` when cookies expire (already-cached players must continue returning their cached names on non-ban lookups).
- Never spam emails or Windows toasts on every failed request during an outage.
- Never let test runs (`NODE_ENV=test`) read or mutate the real `.env` or `.data/` files or send real emails/toasts.
- Never expose a mutating HTTP endpoint on the Express server that is reachable through the Cloudflare Tunnel.

---

## 3. Constraints

- **Runtime**: Windows host running PM2 (`osint-tunnel` → `scripts/start-tunnel.cjs` → `cloudflared` + `pnpm run start:proxy-local` via `ts-node` CommonJS).
- **Zero new npm dependencies**: `resend` is already installed; Windows clipboard and toast notifications run via built-in PowerShell (`Get-Clipboard` / WinRT toast XML) with graceful no-op fallback on non-Windows or failure.
- **Single `.env` contract**: `.env` contains other secrets (`STEAM_API_KEY`, `DATABASE_TOKEN`, `SESSION_SECRET`, `STEAM_BOT_*`, `LOCAL_PROXY_URL`). Programmatic updates must touch ONLY the targeted `GAMERSCLUB_*` keys, preserve all other lines/comments/line-endings, and write atomically (tmp file in same dir + rename).
- **Downstream Vercel contract**:
  - `src/app/api/getCheaterProbability/utils/platformBanMethod/utils/gamersClubBan.ts`: treats HTTP `4xx` as deterministic (no retry, `checked: false, banned: false`), which causes `useCheaterProbability.ts` to skip caching the unverified verdict.
  - `src/app/api/getGamersClubName/route.ts`: treats any non-200 response as `{ gcName: null, notFound: false, confirmed: false, unavailable: true }` and skips the 3-day `unstable_cache`.
- **Lint & Tests**: Strict TypeScript, Airbnb + `@typescript-eslint` + Prettier (`pnpm run lint`), Jest unit tests (`pnpm test`, `@jest-environment node` for `proxy-local`/script tests), mandatory unit tests for every new exported utility.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **A. `.env` as single source of truth + `mtimeMs` hot-reload** | Keep cookies exclusively in `.env`. Before each live scrape, check `statSync('.env').mtimeMs` and reload only `GAMERSCLUB_*` keys when changed. Keep non-secret alert/cooldown metadata in `.data/gc-auth-state.json`. CLI updates `.env` atomically. | Single source of truth (manual `.env` edits and CLI stay 100% consistent; `smoke:gc` and `proxy-local` share the exact same values). Requires careful atomic line-preserving `.env` updates. | **Selected** |
| **B. Separate `.data/gc-cookies.json` overriding `.env`** | CLI writes cookies + expiry metadata to `.data/gc-cookies.json`; proxy reads JSON with `.env` fallback. | Never touches `.env`, but creates two places where cookies can live — manual `.env` edits would be silently shadowed by stale JSON. | Rejected |
| **C. Authenticated `POST /internal/cookies` on Express** | CLI POSTs new cookies to `localhost:3001`. | `cloudflared` proxies public internet traffic via `127.0.0.1`, so IP-checking `127.0.0.1` does not isolate internal endpoints; unnecessary attack surface on the same machine. | Rejected |

---

## 5. Detailed Design

### 5.1 Hot-Reloadable Credentials (`src/proxy-local/utils/gcCredentials.ts`)

Responsible for reading and hot-reloading GamersClub credentials from `.env` (with `process.env` compatibility) and performing atomic `.env` key updates.

- **Keys managed**:
  - `GAMERSCLUB_SESSION_COOKIE`
  - `GAMERSCLUB_CF_CLEARANCE`
  - `GAMERSCLUB_USER_AGENT`
- **Resolution & hot-reload rules**:
  - Tracks `{ envPath, lastMtimeMs, fileValues }` in module state.
  - Exposes `getGamersClubCredentials(options?: { envPath?: string })` returning `{ sessionCookie, cfClearance, userAgent }`.
  - When `NODE_ENV === 'test'` (unless an explicit `envPath` override is passed by tests), hot-reload disk checks are disabled so existing tests mutating `process.env.GAMERSCLUB_*` behave identically to today.
  - Outside tests (or when `envPath` is passed): calls `fs.statSync(envPath)` (wrapped in try/catch; missing `.env` falls back to `process.env`).
  - If `mtimeMs !== lastMtimeMs`: reads `.env`, parses with `parseEnvFile` from `src/lib/env.ts`, extracts ONLY the 3 `GAMERSCLUB_*` keys, updates `process.env` for those 3 keys (deleting if removed from `.env`? No — only updating keys present in `.env` so shell-exported overrides without a `.env` entry still work), records `lastMtimeMs`, and returns `{ ..., reloaded: true }`.
  - When `reloaded === true`, notifies the auth-state module to clear any active expired/alert state (so `/health` immediately reflects recovery or readiness for a fresh check).
  - Exports `updateEnvKeys(envPath, updates: Partial<Record<string, string>>)`:
    - Reads existing file (or empty string if absent), detects dominant EOL (`\r\n` vs `\n`), replaces matching `^KEY=.*$` lines (double-quoted with escaped `"` / `\` if needed — values must reject `\r`/`\n` to prevent env injection), appends missing keys at the end, writes to `${envPath}.tmp-${process.pid}` (`mode: 0o600`), and atomically renames over `envPath`.
  - Exports `resetCredentialsState()` for deterministic unit tests.

### 5.2 Typed Auth Errors & Scrape Propagation (`src/proxy-local/utils/scrapeGamersClubName.ts`)

- **New error class `GamersClubAuthError` (exported, or in `src/proxy-local/utils/gcAuthError.ts`)**:
  - `cause: 'missing_credentials' | 'session_expired' | 'cloudflare_challenge' | 'forbidden'`
  - `statusCode: number` (default `403`)
  - Helper `classifyGamersClub403(error: unknown): GamersClubAuthCause | null`:
    - Only inspects `axios.isAxiosError(err)` with `response.status === 403`.
    - Inspects response headers case-insensitively:
      - If `cf-mitigated` includes `challenge` OR body contains `Just a moment` / `cf-challenge` → `'cloudflare_challenge'`.
      - Else if `x-env-gc` header is present OR `content-type` includes `application/json` → `'session_expired'`.
      - Else → `'forbidden'` (ambiguous 403 — advises checking both `gclubsess` and `cf_clearance` + `User-Agent`).
  - `describeScrapeError` uses `classifyGamersClub403` so logs state the exact cause (`GAMERSCLUB_SESSION_COOKIE expired` vs `GAMERSCLUB_CF_CLEARANCE / GAMERSCLUB_USER_AGENT rejected by Cloudflare`) instead of always blaming `cf_clearance`.
- **Credential check**:
  - `getCookieHeader()` and `getUserAgent()` read through `getGamersClubCredentials()`. Missing `sessionCookie` or `cfClearance` throws `GamersClubAuthError('missing_credentials')`.
- **Propagation semantics**:
  - `scrapeGamersClubProfile(steamId)`:
    - Converts any 403 AxiosError from `/buscar` or `/player/...` into `GamersClubAuthError` and throws it.
    - On successful live scrape (2xx not_found or 200 profile), calls an optional recovery hook / lets `server.ts` record auth success.
  - `scrapeGamersClubNameWithStatus(steamId, allowScrape)`:
    - Fresh cache hit or `allowScrape=false`: unchanged (no network call, no auth error).
    - Stale cache hit + live refresh throws `GamersClubAuthError`: **serves the stale cached entry** (preserves existing card behavior for cached players), AND still invokes an `onAuthError` callback / records the auth failure so ops logs + alerts still fire! (Design call: stale cache still protects UX while not hiding the outage from the operator.)
    - Cache miss + live scrape throws `GamersClubAuthError`: **rethrows** `GamersClubAuthError` to the caller (or returns `{ authError }` — rethrowing keeps `server.ts` clean; wait: check existing `scrapeGamersClubName` / `scrapeGamersClubNameWithStatus` unit tests!).
    - **Backwards-compatibility check with existing unit tests**:
      - `scrapeGamersClubName(steamId)` (default export, thin wrapper used by existing unit tests) can catch `GamersClubAuthError` and return `null`, OR we update the 3 tests in `scrapeGamersClubName.test.ts` that assert `403` / missing-cookie returns `null`. Better: keep `scrapeGamersClubNameWithStatus` and `scrapeGamersClubBan` returning an explicit `{ ..., authError?: GamersClubAuthError }` OR rethrowing from a dedicated proxy-facing option `{ throwOnAuthError?: boolean }`?
      - **Cleaner design**: Make `GamersClubAuthError` propagate out of `scrapeGamersClubProfile` directly, and have `scrapeGamersClubNameWithStatus` & `scrapeGamersClubBan` return an explicit `authError?: GamersClubAuthError` field (default `undefined`) — OR rethrow in `server.ts`!
      - Let's compare:
        - Returning `authError?: { cause: GamersClubAuthCause; message: string }` on `GamersClubNameResult` and `GamersClubProfile` (while keeping `name: null`, `notFound: false`, `banned: false`) keeps `scrapeGamersClubBan` and `scrapeGamersClubName`'s never-throw contract intact for any non-HTTP callers (like `scripts/check-ban.ts`!), AND gives `server.ts` the exact signal to respond **HTTP 403** when `result.authError` is present (and `result.name === null` on name lookups)!
        - Wait: what about stale cache hits? On a stale cache hit where refresh hits 403, `scrapeGamersClubNameWithStatus` returns `{ name: cached.name, notFound: isConfirmedMiss(cached), authError }` — `server.ts` sees `result.authError` (triggers alert + ops log) AND sees `result.name !== null` (still responds HTTP 200 with the cached name)! On a cache miss (`result.name === null && result.authError`), `server.ts` triggers alert + ops log AND responds **HTTP 403**! On `includeBan=true` (`banProfile.authError`), `server.ts` triggers alert + ops log AND responds **HTTP 403**!
        - That is **super clean**, preserves every non-HTTP caller's never-throw safety, preserves stale-cache UX, AND guarantees `server.ts` returns HTTP `403` whenever a live lookup fails auth!

### 5.3 Server HTTP 403 Response & `/health` (`src/proxy-local/server.ts`)

- On `GET /api/gamersclub/:steamId`:
  - If `includeBan=true`:
    - Calls `scrapeGamersClubBan(steamId)`.
    - If `banProfile.authError`:
      - Calls `handleGcAuthFailure(banProfile.authError, steamId)` (writes `writeOpsLog`, updates auth state, fires Resend + Windows toast if cooldown allows — non-blocking / never crashes response).
      - Returns **HTTP 403** `{ error: 'GamersClub authentication expired', code: 'GC_AUTH_EXPIRED', cause: banProfile.authError.cause }`.
    - Else: calls `recordGcAuthSuccess()` (clears expired state so future outages can alert again) and returns HTTP `200` as today.
  - If `includeBan=false`:
    - Calls `scrapeGamersClubNameWithStatus(steamId, allowScrape)`.
    - If `result.authError`:
      - Calls `handleGcAuthFailure(result.authError, steamId)` (ops log + alerts).
      - If `result.name === null && !result.notFound`: returns **HTTP 403** `{ error: 'GamersClub authentication expired', code: 'GC_AUTH_EXPIRED', cause: result.authError.cause }`.
      - Otherwise (stale cache fallback had a cached name or confirmed miss): returns HTTP `200` with the cached value.
    - Else if a live scrape ran and succeeded (`result.liveScraped === true`): calls `recordGcAuthSuccess()`.
- On `GET /health`:
  - Still returns HTTP `200` with `{ status: 'ok', auth: { status: 'ok' | 'expired' | 'unknown', cause: string | null, lastErrorAt: string | null, lastOkAt: string | null } }`.
  - Keeping `/health` HTTP `200` avoids breaking existing uptime checks (`status === 'ok'`), while exposing structured `auth` visibility with zero secrets.

### 5.4 Reactive Alerts & Persistent Cooldown (`src/proxy-local/utils/gcAuthAlerts.ts`)

- **State file**: `.data/gc-auth-state.json` (gitignored under `.data/`, created `0o600`, dirs `0o700`, atomic write via tmp+rename; configurable path via `GC_AUTH_STATE_PATH` for tests).
- **Schema** (non-secret metadata only):
  ```json
  {
    "status": "ok" | "expired" | "unknown",
    "cause": "session_expired" | "cloudflare_challenge" | "missing_credentials" | "forbidden" | null,
    "lastErrorAt": "2026-12-25T21:00:00.000Z" | null,
    "lastOkAt": "2026-12-25T21:41:00.000Z" | null,
    "lastAlertSentAt": "2026-12-25T21:00:01.000Z" | null,
    "consecutiveFailures": 0
  }
  ```
- **Cooldown & deduplication**:
  - Default cooldown: `12 * 60 * 60 * 1000` (12 hours), overridable via `GC_ALERT_COOLDOWN_MS`.
  - In-flight guard prevents two concurrent 403 requests from firing duplicate emails/toasts simultaneously.
  - Cooldown resets (`lastAlertSentAt = null`, `status = 'ok'`, `consecutiveFailures = 0`) when:
    1. A live scrape succeeds (`recordGcAuthSuccess()`), OR
    2. `.env` reloads new credentials (`onCredentialsReloaded()`).
- **Alert channels (fired concurrently, best-effort, never throw)**:
  1. **Durable ops log (every 403)**: `writeOpsLog('proxy-local', 'error', 'GamersClub auth failure', { steamId, cause, consecutiveFailures })` — always written so `pnpm run logs:errors` immediately shows it (sanitized at boundary).
  2. **Resend email (cooldown-gated)**:
     - Reads `RESEND_API_KEY` and `GC_ALERT_EMAIL || FEEDBACK_RESEND_EMAIL` lazily. If either is missing, logs a warning once and skips gracefully.
     - Sends via `new Resend(apiKey).emails.send(...)` from `SteamReveal <onboarding@resend.dev>` with subject `[SteamReveal] GamersClub cookies expirados (${cause})` and plain instructions: copy cookies from DevTools → run `pnpm run gc:cookies`.
  3. **Windows Toast Notification (cooldown-gated)**:
     - Runs only on `process.platform === 'win32'` (and skipped under `NODE_ENV=test` unless injected).
     - Spawns `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command ...` using native WinRT `Windows.UI.Notifications.ToastNotificationManager` XML toast (zero third-party modules required; safe static text with no user input interpolation, 5s timeout, unref'd / errors swallowed and logged).
     - Title: `SteamReveal — GamersClub 403`, Body: `Cookies expirados (${cause}). Copie do DevTools e rode: pnpm run gc:cookies`.

### 5.5 One-Command Cookie Import CLI (`src/proxy-local/utils/parseGcCookies.ts` + `scripts/update-gc-cookies.ts`)

Added as `"gc:cookies": "ts-node -O \"{\\\"module\\\": \\\"commonjs\\\"}\" scripts/update-gc-cookies.ts"` in `package.json`.

- **Pure parser (`src/proxy-local/utils/parseGcCookies.ts`)** — fully unit-tested:
  - Accepts:
    1. **DevTools Application → Cookies TSV** (exact format from Edge/Chrome copy-all, where columns are `Name\tValue\tDomain\tPath\tExpires...`): extracts `gclubsess` and `cf_clearance`, plus optional `sessionExpiresAt` from column 5 if valid ISO date.
    2. **`Cookie:` header / semicolon-separated pairs** (e.g., `gclubsess=...; cf_clearance=...` or copied `Request Headers` line).
    3. **Key=value lines** (e.g., `.env`-style lines).
  - Validates extracted values: non-empty, no whitespace/control chars (`\r`/`\n`), no quotes/semicolons; returns clear error message listing which cookie is missing (`gclubsess` and/or `cf_clearance`).
- **CLI flow (`scripts/update-gc-cookies.ts`)**:
  - Input source priority:
    1. `--file <path>` (reads file, optional `--delete-file` flag to remove temporary file after success)
    2. `--stdin` (reads piped stdin)
    3. Default: reads clipboard (`powershell.exe -NoProfile -Command "Get-Clipboard -Raw"` on Windows; `pbpaste`/`xclip` fallback on macOS/Linux).
  - Optional flags:
    - `--ua "<user-agent>"`: also updates `GAMERSCLUB_USER_AGENT` in `.env` (handy when Chrome/Edge bumps major version).
    - `--skip-verify`: writes `.env` without running the live validation check.
  - **Live verification before writing** (default):
    - Uses `GC_SMOKE_ACTIVE_STEAM_ID` from `.env` (falls back to warning + skip if unset).
    - Tests the candidate `gclubsess` + `cf_clearance` + effective `User-Agent` live against GamersClub `/buscar` + profile extraction **before** touching `.env`.
    - If verification gets `403`, refuses to overwrite `.env` and prints the exact cause (`session_expired` vs `cloudflare_challenge` — reminding to pass `--ua` if browser version changed).
  - **On success**:
    - Calls `updateEnvKeys('.env', ...)` atomically.
    - Resets `.data/gc-auth-state.json` to `ok` (so `/health` and alert cooldown reset immediately).
    - Prints a concise confirmation (extracted player name + lengths only — **never prints cookie values!**) and notes that the running `osint-tunnel` proxy will hot-reload automatically on the next request without restarting the tunnel or touching Vercel.

---

## 6. Verification & Testing Strategy

- **Unit tests (Jest, `@jest-environment node`)**:
  - `src/proxy-local/utils/parseGcCookies.test.ts`: DevTools TSV (exact real-world shape), `Cookie:` header, key=value lines, missing `gclubsess` / missing `cf_clearance`, malformed/whitespace/newline rejection, `sessionExpiresAt` extraction.
  - `src/proxy-local/utils/gcCredentials.test.ts`: initial `.env` load, `mtimeMs` hot-reload detection, unchanged `mtimeMs` skips disk read, `updateEnvKeys` preserves comments/unrelated keys/CRLF/LF, appends missing keys, rejects newline injection, atomic rename.
  - `src/proxy-local/utils/gcAuthAlerts.test.ts`: 403 classification (`session_expired` vs `cloudflare_challenge` vs `forbidden`), cooldown enforcement + persistence across reloads, concurrent in-flight dedupe, recovery resets cooldown, Resend + Windows toast best-effort failures never throw, zero secrets in logged/emitted payloads.
  - `src/proxy-local/utils/scrapeGamersClubName.test.ts`: update/add cases asserting `authError` propagation on 403 & missing credentials, stale cache fallback still surfaces `authError` while returning cached name, live 403 cause classification.
  - `src/proxy-local/server.test.ts` (or route handler extracted into testable `createProxyApp()`): HTTP `403` returned on live auth failure for both name lookup (cache miss) and `?includeBan=true`, HTTP `200` preserved on stale cache hit while still invoking auth alert, `/health` reports `auth.status`.
- **Downstream compatibility check**: existing `src/app/api/getGamersClubName/route.test.ts` and `src/app/api/getCheaterProbability/utils/platformBanMethod/utils/gamersClubBan.test.ts` pass unchanged (add explicit 403 test to `getGamersClubName/route.test.ts` if not already covered).
- **Repo gates**: `pnpm run lint`, `pnpm test`, `pnpm exec tsc --noEmit`.

---

## 7. Left to the Builder

- Exact extraction boundary for `createProxyApp()` in `src/proxy-local/server.ts` (keeping `server.ts`'s import-side-effect boundary clean so tests can import the app factory without binding port 3001 or installing global crash handlers).
- Exact PowerShell WinRT toast XML script escaping/invocation details and timeout value.
- Minor doc updates in `GAMERSCLUB_PROXY.md` and `.env.example` (optional `GC_ALERT_EMAIL` / `GC_ALERT_COOLDOWN_MS` comments).
