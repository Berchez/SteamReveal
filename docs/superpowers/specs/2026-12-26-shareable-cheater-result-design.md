# Shareable Cheater Result (Verified Dynamic OG Card + ReportBox Share Bar) — Design Document

**Date:** 2026-12-26
**Status:** Approved (implementation plan ready)
**Scope:** Full-stack feature spanning migration `023` (`player_cheater_verdicts`), `db:smoke`, Analytics DAL, server-verified verdict persistence + on-demand `revalidatePath` in `POST /api/getCheaterProbability`, dynamic `opengraph-image.tsx` (`next/og` + bundled Roboto fonts + lightweight `getSteamIdentity`), player page `generateMetadata`, pure client Canvas 2D PNG card renderer + Discord/WhatsApp text formatter, `ReportBox` share actions, and 8-locale i18n.

---

## 1. Intent & Why

When CS2 players check a suspicious opponent on SteamReveal, the natural next action is sharing the verdict with teammates in **Discord, WhatsApp, or X** — either by pasting the player link or dropping a screenshot of the verdict.

Today, both paths underperform:
1. **Pasting the player URL** (`/{locale}/player/{steamId}`) renders a tiny `summary` card with only the 184px Steam avatar and generic profile copy — with no cheater verdict or SteamReveal card branding.
2. **Inside `ReportBox`**, there is no share button at all. Users have to manually screenshot or scroll up to the generic `ShareBar` (which shares a plain link with no verdict or reasons).

Making cheater verdicts effortlessly shareable in both ways turns every match check into organic word-of-mouth advertising (`steam-reveal.vercel.app`) and upgrades social/search click-through rates via 1200×630 `summary_large_image` previews — while guaranteeing **zero spoofing** by persisting public verdicts exclusively from the server-side prediction route (`POST /api/getCheaterProbability`).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Server-verified public verdict store (`023_player_cheater_verdicts.sql`):**
  - New table `player_cheater_verdicts (steam_id TEXT PRIMARY KEY, score REAL NOT NULL, computed_at TEXT NOT NULL)` written **exclusively** by `POST /api/getCheaterProbability` right after the real server-side prediction completes.
  - Prevents spoofing/defamation via the unauthenticated `POST /api/recordAnalyticsCheater` endpoint.
  - Triggers on-demand `revalidatePath` across all 8 locales for both `/{locale}/player/{steamId}` and `/{locale}/player/{steamId}/opengraph-image` so pasting a link right after running a check immediately reflects the fresh verdict (no 1–6h ISR lag).
- **Dynamic 1200×630 OpenGraph image (`src/app/[locale]/player/[steamId]/opengraph-image.tsx`):**
  - Uses lightweight `getSteamIdentity(steamId)` for 17-digit SteamID64s (skipping `getUserOwnedGames`, 10-min TTL memo, 4s timeout) and falls back to `getPlayerProfile(steamId)` only for non-17-digit vanity slugs.
  - Renders a branded dark-purple 1200×630 card with bundled local Roboto Regular + Bold `.ttf` fonts (full Latin + Latin-ext + Cyrillic coverage across all 8 locales, zero runtime Google Fonts fetches, works offline in tests).
  - Shows avatar (or monogram fallback), nickname, SteamID64, and — when a recent verified verdict exists (≤ 30 days) — a color-coded verdict badge (`Highly Suspect` / `Suspect` / `Inconclusive` / `Innocent` / `Very Trusted`).
  - When no recent verified verdict exists, renders a clean branded profile OSINT card.
  - Upgrades `src/app/[locale]/player/[steamId]/page.tsx` `generateMetadata` from `summary` to `summary_large_image` pointing to the dynamic OG route, and enriches `description` with the verified verdict when available.
- **One-click sharing directly inside `ReportBox`:**
  - **Copy summary (Discord / WhatsApp):** copies a clean, formatted multi-line verdict + top 3 reasons + player URL.
  - **Copy image (PNG)** (when browser supports `ClipboardItem` + `navigator.clipboard.write`) and **Download PNG:** renders a 1200×630 PNG card client-side via native Canvas 2D (zero new npm dependencies) containing avatar/monogram, nickname, SteamID64, outcome badge + title, up to 3 localized reasons, and the `steam-reveal.vercel.app` URL watermark.
  - **Quick X & WhatsApp links** pre-filled with the verdict + player URL.
- **Full 8-locale support** (`en, pt, es, fr, de, ru, uk, pl`).

### Non-Goals
- **No raw numeric probability percentage on public cards:** `ReportBox` communicates categorical verdicts (using `@/lib/cheaterOutcomeBands`), not raw ML decimal numbers; both the OG card and Canvas PNG keep the same categorical verdict contract.
- **No storing individual reason bullets in Turso:** `player_cheater_verdicts` stores only `(steam_id, score, computed_at)`; detailed reasons appear on the client-generated PNG and copied Discord summary where `CheaterReport` already computed them.
- **No third-party screenshot libraries** (`html2canvas`, `dom-to-image`, etc.) that bloat client bundle size.
- **No changes to `POST /api/recordAnalyticsCheater` or the analytics dashboard's `cheater_results` table.**

### Anti-Goals (Failure Conditions Even If Code "Works")
- **Public verdict spoofing:** `opengraph-image.tsx` and `page.tsx` `generateMetadata` MUST NEVER read from client-submitted `cheater_results`; they MUST read ONLY from `player_cheater_verdicts`.
- **Breaking `POST /api/getCheaterProbability` on Turso errors:** verdict persistence and `revalidatePath` MUST be fail-open (`withTimeout(..., 2500)` + `try/catch` + loud `logRouteError`) so a Turso blip never turns a real prediction into a 500.
- **Breaking ISR on player pages:** neither `page.tsx` nor `opengraph-image.tsx` may read `cookies()` or `headers()`.
- **Hanging crawlers or SSR on a slow Turso DB:** every Turso read in `generateMetadata` and `opengraph-image.tsx` MUST be wrapped in `withTimeout` (≤ 2.5s) and `.catch(() => null)` fail-open.
- **Runtime Google Fonts network fetches in `opengraph-image.tsx`:** Satori MUST render exclusively with bundled local Roboto Regular + Bold `.ttf` font buffers (works across `ru`, `uk`, `pl`, `de`, `pt`, `fr`, `es`, `en` offline).
- **Canvas taint (`SecurityError`) breaking PNG export:** avatar loading in Canvas MUST attempt `crossOrigin = 'anonymous'` with a short timeout and fall back cleanly to a drawn monogram circle.
- **SSRF via `opengraph-image.tsx` avatar fetch:** only allow Steam avatar CDN hosts (`avatars.steamstatic.com`, `avatars.akamai.steamstatic.com`, `avatars.cloudflare.steamstatic.com`) or `data:image/` (mock mode).
- **Satori crashes on Unicode emojis:** `opengraph-image.tsx` MUST NOT render Unicode color emojis; use pure inline `<svg>` icons inside `ImageResponse`.
- **Breaking existing `e2e/cheater-report.spec.ts` selectors:** `ReportBox` must keep its `.bg-purple-900.border-2` outer box and outcome border color classes intact.

---

## 3. Constraints

- **Deploy order (load-bearing):** Migration `023_player_cheater_verdicts.sql` MUST be applied to Turso via `pnpm run db:migrate` **before** deploying the new application code (same contract as migrations `012`–`022`). Never rename or edit the file after applying.
- **Runtime:** `opengraph-image.tsx` uses `export const runtime = 'nodejs'` (consistent with `getSteamIdentity`, `getPlayerProfile`, and Turso hrana; `next/og` `ImageResponse` verified available in `next@14.2.35`).
- **Robots compatibility:** `src/app/robots.ts` blocks `/api/` and `/private/`, NOT `/{locale}/player/{steamId}/opengraph-image`.
- **No new npm packages:** use built-in `next/og` (`ImageResponse`) and native browser Canvas 2D API.
- **Zero-DB local/mock mode:** when `process.env.DATABASE_URL` is unset (dev/E2E mock mode), `upsertVerifiedCheaterVerdict` is a no-op and `getVerifiedCheaterVerdict` returns `null` cleanly without throwing.
- **Package manager & verification:** `pnpm` only; `pnpm run lint`, `pnpm exec tsc --noEmit`, `pnpm test`, and `pnpm run db:smoke` (after migration 023) must pass.
- **Git boundary:** leave all changes uncommitted unless explicitly instructed to commit.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **A — Dynamic OG image only** | `opengraph-image.tsx` (1200×630) + `summary_large_image` without `ReportBox` share buttons. | Upgrades pasted links and SEO CTR, but offers no share bar inside `ReportBox` and cannot share detailed suspicion/innocence reasons. | Rejected |
| **B — Client `ReportBox` share bar only** | Canvas 2D PNG export + Discord/WhatsApp formatted text copy inside `ReportBox`. | Includes exact reasons on downloaded/copied cards, but pasted URLs still unfurl as tiny 184px generic Steam avatars. | Rejected |
| **C-1 — Combo with server-verified `player_cheater_verdicts` + on-demand `revalidatePath`** | Migration `023` stores real verdicts exclusively from `POST /api/getCheaterProbability` and immediately revalidates player page + OG image, paired with the full `ReportBox` share bar (Discord text + Canvas PNG + X/WhatsApp). | Zero spoofing/defamation vector, immediate link freshness after checking a suspect, lightweight `getSteamIdentity` on OG renders, bundled multi-script fonts; costs 1 tiny table migration (`023`). | **Chosen by user** |
| **C-2 — Combo with profile-only OG card (no verdict in OG/Google)** | Branded 1200×630 profile OG card + `ReportBox` share bar only for verdicts. | Zero migration, but pasted links in Discord/WhatsApp do not show the cheater verdict badge. | Rejected |

---

## 5. Detailed Design

### 5.1 Migration (`src/lib/analytics/migrations/023_player_cheater_verdicts.sql`) & `db:smoke`

```sql
CREATE TABLE IF NOT EXISTS player_cheater_verdicts (
  steam_id    TEXT PRIMARY KEY,   -- SteamID64 (/^\d{17}$/, enforced in DAL)
  score       REAL NOT NULL,      -- 0..1 server-computed cheater probability
  computed_at TEXT NOT NULL       -- ISO-8601 UTC timestamp
);
```
- Idempotent via `CREATE TABLE IF NOT EXISTS` + `_migrations` tracking.
- Commented manual rollback at bottom (`DROP TABLE IF EXISTS player_cheater_verdicts; DELETE FROM _migrations WHERE filename = '023_player_cheater_verdicts.sql';`).
- Update `scripts/db-smoke.ts` `EXPECTED_TABLES` to include `'player_cheater_verdicts'` so a skipped migration fails pre-push loudly.

---

### 5.2 Shared Helpers & Outcome Styling (`src/lib/cheaterShareMeta.ts`)

Pure, dependency-free module shared by server OG image, `page.tsx`, and client Canvas renderer:
- **`OUTCOME_CARD_PALETTE: Record<ReportOutcomeKey, { accent: string; badgeBg: string; badgeText: string }>`**:
  - `highlySuspect`: `{ accent: '#ef4444', badgeBg: 'rgba(239, 68, 68, 0.20)', badgeText: '#fca5a5' }`
  - `suspect`: `{ accent: '#f97316', badgeBg: 'rgba(249, 115, 22, 0.20)', badgeText: '#fdba74' }`
  - `inconclusive`: `{ accent: '#eab308', badgeBg: 'rgba(234, 179, 8, 0.20)', badgeText: '#fde047' }`
  - `innocent`: `{ accent: '#22c55e', badgeBg: 'rgba(34, 197, 94, 0.20)', badgeText: '#86efac' }`
  - `veryTrusted`: `{ accent: '#10b981', badgeBg: 'rgba(16, 185, 129, 0.20)', badgeText: '#6ee7b7' }`
- **`OUTCOME_TITLE_KEYS: Record<ReportOutcomeKey, string>`**: maps each `ReportOutcomeKey` to its `CheaterReport.*Title` key (`veryTrustedTitle`, `innocentTitle`, `inconclusiveTitle`, `suspectTitle`, `highlySuspectTitle`).
- **`normalizeCheaterScoreFraction(raw: unknown): number | null`**: returns `null` for non-finite / negative / `> 100`; divides by 100 if `> 1`, else returns as `0..1`.
- **`isAllowedSteamAvatarUrl(url: unknown): url is string`**: allows `data:image/(png|jpeg|webp|gif);base64,...` (mock fixtures) or `https:` URLs whose hostname is in `['avatars.steamstatic.com', 'avatars.akamai.steamstatic.com', 'avatars.cloudflare.steamstatic.com']`.
- **`truncateText(text: string, maxLen: number): string`**: safe display truncation with `…`.

---

### 5.3 Analytics DAL (`src/lib/analytics/db.ts` & `src/lib/analytics/types.ts`)

Add `VerifiedCheaterVerdict` in `src/lib/analytics/types.ts`:
```ts
export interface VerifiedCheaterVerdict {
  /** Normalized 0-1 server-computed cheater probability fraction. */
  score: number;
  /** Outcome band classified via classifyCheaterOutcome(score). */
  outcome: ReportOutcomeKey;
  /** ISO-8601 UTC timestamp when the server computed the verdict. */
  computedAt: string;
}
```

Add two functions in `src/lib/analytics/db.ts`:
1. **`upsertVerifiedCheaterVerdict(steamId: string, score: number, computedAt?: string): Promise<void>`**:
   - Validates `assertSteamId64(steamId)` and `normalizeCheaterScoreFraction(score)` (throws on invalid input).
   - No-op when `!process.env.DATABASE_URL`.
   - Upserts `(steam_id, score, computed_at)` into `player_cheater_verdicts` (`ON CONFLICT(steam_id) DO UPDATE SET score = excluded.score, computed_at = excluded.computed_at`).
2. **`getVerifiedCheaterVerdict(steamId: string, maxAgeDays = 30): Promise<VerifiedCheaterVerdict | null>`**:
   - Validates `assertSteamId64(steamId)` and finite `maxAgeDays > 0`.
   - Returns `null` immediately when `!process.env.DATABASE_URL`.
   - Computes `cutoffIso = new Date(Date.now() - maxAgeDays * 86_400_000).toISOString()`.
   - Executes O(1) primary-key lookup:
     ```sql
     SELECT score, computed_at
     FROM player_cheater_verdicts
     WHERE steam_id = ? AND computed_at >= ?
     ```
   - Normalizes `score` via `normalizeCheaterScoreFraction`; returns `{ score, outcome: classifyCheaterOutcome(score), computedAt }` or `null`.

---

### 5.4 Server-Side Persistence & Revalidation (`src/app/api/getCheaterProbability/route.ts`)

Right after computing `boostedProbability` (before returning `200`):
- Persist via `withTimeout(upsertVerifiedCheaterVerdict(targetSteamId, boostedProbability), 'getCheaterProbability:verdictPersist', 2500)` inside a fail-open `try/catch` (loud `logRouteError` on error — never fails the prediction response).
- Only when `upsertVerifiedCheaterVerdict` succeeded (and `process.env.DATABASE_URL` is configured), call `revalidatePath` inside a `try/catch` (safe in unit tests outside Next request context) for every locale in `SUPPORTED_LOCALES`:
  - `revalidatePath(\`/\${loc}/player/\${targetSteamId}\`)`
  - `revalidatePath(\`/\${loc}/player/\${targetSteamId}/opengraph-image\`)`
  *(My call: revalidating all 8 locales guarantees consistent previews whether the user shares the `/pt/` link and a teammate opens `/en/` or Discord hits any localized URL; `revalidatePath` is local Next cache invalidation with negligible cost.)*

---

### 5.5 Lightweight Identity & Bundled OG Fonts (`src/lib/steamPlayerSummary.ts`, `src/lib/getSteamIdentity.ts`, `src/lib/og/ogFonts.ts`)

1. **Lightweight identity for OG renders *(my call from Builder Check #4)*:**
   - Extend `SteamPlayerSummary` (`src/lib/steamPlayerSummary.ts`) with optional `avatarfull?: unknown`.
   - Extend `SteamIdentity` (`src/lib/getSteamIdentity.ts`) with optional `avatarFullUrl?: string` (populated from `player.avatarfull` when non-empty string, falling back to `avatarmedium`; `MOCK_AVATAR_URL` in mock mode). Existing callers (`SiteNav`) stay untouched.
   - Create helper `resolveOgPlayerIdentity(steamIdOrVanity: string)`:
     - When `isSteamId64(steamIdOrVanity)`: calls `getSteamIdentity(steamIdOrVanity)` directly (10-min TTL memo, 0 `getUserOwnedGames` calls!).
     - When non-17-digit vanity slug: falls back to `getPlayerProfile(steamIdOrVanity)` to resolve vanity → `{ steamId: profile.steamID, nickname: profile.nickname, avatarUrl: profile.avatar.large }`.
2. **Bundled local fonts *(my call from Builder Check #3)*:**
   - Place Apache-2.0 licensed **Roboto Regular (`Roboto-Regular.ttf`)** and **Roboto Bold (`Roboto-Bold.ttf`)** covering Latin + Latin-ext + Cyrillic in `src/lib/og/fonts/`.
   - Create `src/lib/og/ogFonts.ts` with module-cached `loadOgFonts()` reading both TTF buffers once via `fs.promises.readFile(path.join(process.cwd(), 'src/lib/og/fonts', ...))` and returning Satori `FontOptions[]` (`name: 'Roboto'`, weights `400` and `700`).
   - Verify Vercel serverless file inclusion (`outputFileTracingIncludes` in `next.config.mjs` for the OG route if needed — check/configure cleanly so Vercel always bundles `src/lib/og/fonts/*.ttf`).

---

### 5.6 Dynamic OG Image (`src/app/[locale]/player/[steamId]/opengraph-image.tsx`) & `generateMetadata`

#### `opengraph-image.tsx`
- Exports:
  - `export const runtime = 'nodejs';`
  - `export const revalidate = 3600;`
  - `export const size = { width: 1200, height: 630 };`
  - `export const contentType = 'image/png';`
  - `export const alt = 'SteamReveal CS2 & Steam Profile Analysis';`
- Resolves `locale` against `SUPPORTED_LOCALES` (fallback `DEFAULT_LOCALE`).
- Resolves identity via `resolveOgPlayerIdentity(steamId)` (fail-open to `null`).
- When identity resolves, fetches `verdict = await withTimeout(getVerifiedCheaterVerdict(identity.steamId), 'og:verdict', 2500).catch(() => null)`.
- Loads translations (`CheaterReport` + `Share`) and bundled Roboto fonts via `loadOgFonts()`.
- Renders 1200×630 `new ImageResponse(...)` using Satori-compatible flexbox JSX and pure inline `<svg>` icons (zero Unicode color emojis):
  - **Header:** Steam avatar (`112×112` rounded `<img>` only if `isAllowedSteamAvatarUrl(identity.avatarUrl)` passes; else purple monogram circle) + truncated nickname + `SteamID: ${identity.steamId}` + top-right `SteamReveal` pill.
  - **Center panel:**
    - When `verdict` is present: outcome-colored accent border & pill badge (`tCheater(OUTCOME_TITLE_KEYS[verdict.outcome])`) + localized subtitle (`tShare('ogCheaterSubtitle')`).
    - When `verdict` is `null` (or profile unresolved): purple accent panel with localized profile/OSINT tagline (`tShare('ogProfileSubtitle')`).
  - **Footer:** `steam-reveal.vercel.app/${resolvedLocale}/player/${identity?.steamId ?? steamId}`.

#### `src/app/[locale]/player/[steamId]/page.tsx` (`generateMetadata`)
- Fetch `verdict` (when `profile` resolved) via `withTimeout(getVerifiedCheaterVerdict(profile.steamID), 'metadata:verdict', 2000).catch(() => null)` — fail-open to `null`.
- Compute `ogImageUrl = `/${locale}/player/${encodeURIComponent(steamId)}/opengraph-image``.
- When `verdict` is present, set `description = t('descriptionWithVerdict', { nickname: profile.nickname, verdict: tCheater(OUTCOME_TITLE_KEYS[verdict.outcome]) })`; otherwise keep `t('description', { nickname: profile.nickname })`.
- Set:
  - `openGraph.images = [{ url: ogImageUrl, width: 1200, height: 630, alt: title }]`
  - `twitter.card = 'summary_large_image'`
  - `twitter.images = [ogImageUrl]`
- Update `src/app/[locale]/player/[steamId]/page.test.ts` to assert both verdict-present and profile-only metadata + `summary_large_image` + OG URL.

---

### 5.7 Client Share Helpers (`src/app/components/ReportBox/cheaterShare.ts`) & `ReportBox` UI

Pure module (`src/app/components/ReportBox/cheaterShare.ts`):
1. **`pickTopShareReasons(outcome, suspicionReasons, innocenceReasons, max = 3): string[]`**:
   - `highlySuspect` / `suspect`: `suspicionReasons.slice(0, max)`.
   - `veryTrusted` / `innocent`: `innocenceReasons.slice(0, max)`.
   - `inconclusive`: up to `Math.min(2, suspicionReasons.length)` suspicion reasons + fill remaining up to `max` from innocence reasons (and fill leftover from suspicion if needed).
2. **`buildCheaterShareText({ nickname, verdictTitle, icon, reasons, url }): string`**:
   - Clean Discord / WhatsApp multi-line summary (verdict header + up to 3 `• reason` bullets + blank line + player URL).
3. **`buildCheaterShortShareText({ nickname, verdictTitle, icon }): string`**:
   - Compact 1-line text for X/WhatsApp intents (`"{icon} {nickname}: {verdictTitle} — SteamReveal"`).
4. **`renderCheaterCardPng(params): Promise<Blob>`**:
   - Offscreen 1200×630 `<canvas>` (2D context), dark gradient background (`#141422` → `#1e1633`), outcome-colored outer border, top-right `SteamReveal` pill, avatar (`loadCorsImage(avatarUrl, 1500)` only when `isAllowedSteamAvatarUrl` passes, seamlessly falling back to drawn purple gradient monogram circle — never tainted!), truncated nickname, SteamID64, verdict badge + title, up to 3 word-wrapped bullet lines (clipped with `…`), and bottom URL watermark (`steam-reveal.vercel.app/{locale}/player/{steamId}`).
5. **`canCopyImageToClipboard()`**, **`copyPngToClipboard(blob)`**, **`downloadPngBlob(blob, filename)`** (sanitized filename `steamreveal-cheater-${safeId}.png`).

UI wiring (`Home.tsx` → `CheaterReport.tsx` → `ReportBox.tsx`):
- `Home.tsx` passes `steamId={targetInfoJson?.profileInfo?.steamID ?? ''}` and `avatarUrl={targetInfoJson?.profileInfo?.avatar?.large}` into `<CheaterReport />`, which forwards `{ steamId, nickname, avatarUrl }` as optional props to `<ReportBox />`.
- When `steamId` is non-empty, `ReportBox` renders a compact responsive share bar (`data-testid="cheater-share-bar"`, separated by `border-t border-white/10 pt-4 mt-5`):
  - **Copy summary** button → copies formatted Discord/WhatsApp text (`Copied!` for 2s).
  - **Copy image** button (shown when `canCopyImageToClipboard()` is true) → generates Canvas PNG and copies to clipboard, automatically falling back to PNG download if clipboard write fails.
  - **Download PNG** button → generates Canvas PNG and triggers download.
  - **Share on X** and **Share on WhatsApp** links (`<a target="_blank" rel="noopener noreferrer">`) pre-filled with verdict + player URL using existing `XLogoIcon` / `WhatsAppLogoIcon`.
  - Busy lock while PNG renders, `aria-live="polite"` feedback, clean error feedback if Canvas fails, timers cleared on unmount.

---

### 5.8 Internationalization (`messages/{en,pt,es,fr,de,ru,uk,pl}.json`)

Add localized keys across all 8 locale files:
- `Metadata.Player.descriptionWithVerdict` (with `{nickname}` and `{verdict}`)
- `Share.ogCheaterSubtitle`
- `Share.ogProfileSubtitle`
- `Share.copySummary`
- `Share.copyImage`
- `Share.imageCopied`
- `Share.downloadImage`
- `Share.imageDownloaded`
- `Share.imageError`
- `Share.shareResultLabel`

---

## 6. Verification & Testing Strategy

1. **Migration & DAL integration tests (`src/lib/analytics/db.integration.test.ts` & `db.test.ts`):**
   - Apply `023_player_cheater_verdicts.sql` against real in-memory libSQL.
   - `upsertVerifiedCheaterVerdict` + `getVerifiedCheaterVerdict`: round-trip, overwrite on repeat calculation, `maxAgeDays` expiry cutoff, `null` when missing or `DATABASE_URL` unset, SteamID64 + score validation.
2. **Pure helper tests (`src/lib/cheaterShareMeta.test.ts`):**
   - `normalizeCheaterScoreFraction`, `isAllowedSteamAvatarUrl`, `truncateText`.
3. **Prediction route tests (`src/app/api/getCheaterProbability/route.test.ts`):**
   - Persists `boostedProbability` via `upsertVerifiedCheaterVerdict` and calls `revalidatePath` for player + OG image; stays fail-open (still 200) if persistence or `revalidatePath` throws/times out.
4. **OG image & Metadata tests:**
   - `src/app/[locale]/player/[steamId]/page.test.ts`: `summary_large_image`, OG URL, enriched `descriptionWithVerdict` when verified verdict exists, default `description` when absent/error.
   - `src/app/[locale]/player/[steamId]/opengraph-image.test.ts`: offline `ImageResponse` (200, `image/png`) with bundled Roboto fonts for verdict-present (including Cyrillic `ru`!), profile-only, unresolved profile, and disallowed avatar URL.
5. **Client share helper & `ReportBox` tests:**
   - `src/app/components/ReportBox/cheaterShare.test.ts`: `pickTopShareReasons` across all 5 bands, `buildCheaterShareText`, `buildCheaterShortShareText`, `renderCheaterCardPng` (including CORS fallback to monogram), `copyPngToClipboard` fallback, and 8-locale i18n parity across `messages/*.json`.
   - `src/app/components/ReportBox/ReportBox.test.tsx`: renders share bar with `steamId`, hides without `steamId`, copies summary, copies/downloads PNG (including clipboard-fail → download fallback), X/WhatsApp links carry verdict + URL.
6. **Full repo gates:** `pnpm run lint`, `pnpm exec tsc --noEmit`, `pnpm test`, and post-migration `pnpm run db:smoke`.

---

## 7. What's Left to the Builder

- Obtaining/committing the two Apache-2.0 Roboto `.ttf` files (`Roboto-Regular.ttf`, `Roboto-Bold.ttf` with Latin + Latin-ext + Cyrillic) in `src/lib/og/fonts/` and verifying `next.config.mjs` traces them into the serverless bundle.
- Exact inline `<svg>` icon path geometry inside `opengraph-image.tsx` and exact Canvas 2D word-wrap/spacing inside `cheaterShare.ts`.
- Exact Tailwind compact responsive wrapping for the `ReportBox` share bar at 390px mobile width.
