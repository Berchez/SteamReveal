# Shareable Cheater Result Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make CS2 cheater verdicts shareable both via a server-verified 1200×630 OpenGraph preview card (`opengraph-image.tsx` + `summary_large_image` metadata) and via one-click share actions inside `ReportBox` (Discord/WhatsApp formatted text, native Canvas 2D PNG copy/download, and X/WhatsApp intents).

**Architecture:** Migration `023_player_cheater_verdicts.sql` adds a dedicated `player_cheater_verdicts` table written exclusively by `POST /api/getCheaterProbability` (fail-open, followed by on-demand `revalidatePath` across all 8 locales) so public OG cards and search snippets cannot be spoofed via the unauthenticated analytics write route. `opengraph-image.tsx` uses lightweight `getSteamIdentity` for SteamID64s (avoiding `getUserOwnedGames`) and bundled local Roboto Regular/Bold `.ttf` fonts (Latin + Latin-ext + Cyrillic, zero runtime Google Fonts fetches), while `ReportBox` renders client-side 1200×630 PNGs via native Canvas 2D with CORS-safe monogram fallback.

**Tech Stack:** TypeScript (strict), Next.js 14.2 App Router (`runtime = 'nodejs'`, `next/og` `ImageResponse`, `revalidatePath`), Turso / `@libsql/client`, HTML5 Canvas 2D, `next-intl` (8 locales), Jest + React Testing Library, `pnpm`.

**Spec:** `docs/superpowers/specs/2026-12-26-shareable-cheater-result-design.md`

## Global Constraints

- **Package manager:** `pnpm` only (never `npm`). Single Jest file: `pnpm exec jest --runTestsByPath <file>`.
- **Deploy order:** `023_player_cheater_verdicts.sql` MUST be applied via `pnpm run db:migrate` BEFORE deploying new code; never rename/edit the SQL file after applying.
- **Anti-spoofing invariant:** Public OG images and `player/[steamId]/page.tsx` metadata MUST read ONLY from `player_cheater_verdicts`, NEVER from client-submitted `cheater_results`.
- **Fail-open & ISR invariants:** Every Turso write/read in `getCheaterProbability`, `generateMetadata`, and `opengraph-image.tsx` MUST be bounded by `withTimeout` (≤ 2.5s) and fail open; `page.tsx` and `opengraph-image.tsx` MUST NOT call `cookies()` or `headers()`.
- **No new npm packages:** use built-in `next/og` and native browser Canvas 2D API.
- **No emojis in Satori / no runtime Google Fonts fetches:** `opengraph-image.tsx` uses inline `<svg>` icons and bundled local Roboto Regular + Bold `.ttf` fonts.
- **i18n parity:** All 8 locales (`en, pt, es, fr, de, ru, uk, pl`) in `messages/*.json` must define identical new keys and ICU placeholders.
- **Selector compatibility:** `ReportBox` MUST keep `.bg-purple-900.border-2` + outcome border classes so `e2e/cheater-report.spec.ts` remains green.
- **Git boundary:** Do NOT run `git commit` or `git push` without explicit user permission in the current session.

## Review Focus

1. **Cross-origin Steam avatar tainting Canvas 2D (`SecurityError`) or hanging offline:** `renderCheaterCardPng` must attempt `crossOrigin = 'anonymous'` with a 1500ms timeout ONLY for `isAllowedSteamAvatarUrl` URLs and fall back seamlessly to a drawn monogram circle so PNG generation never rejects with `SecurityError` (pinned in Task 5).
2. **Browser clipboard image write denied or unsupported (Firefox / non-HTTPS / permission denied):** Clicking "Copy image" when `navigator.clipboard.write` throws must fall back automatically to downloading the PNG file and show saved feedback instead of leaving the user with an error (pinned in Task 5).
3. **Cyrillic (`ru`, `uk`) & extended-Latin (`pl`, `de`, `pt`, `fr`, `es`) OG rendering offline:** `opengraph-image.tsx` must render real PNG bytes offline in Jest using bundled Roboto TTF buffers without attempting any external `fonts.googleapis.com` request (pinned in Task 4).
4. **Slow/dead Turso or `revalidatePath` throwing outside Next request context:** `POST /api/getCheaterProbability` must still return `200` with `cheaterProbability`, and `generateMetadata` / `opengraph-image.tsx` must degrade cleanly to profile-only output (pinned in Tasks 2 & 4).
5. **Stale verdicts (> 30 days) or un-configured `DATABASE_URL` (local dev / E2E mock mode):** `getVerifiedCheaterVerdict` must return `null` cleanly (never throw, never display an expired verdict on public previews) and `upsertVerifiedCheaterVerdict` must be a silent no-op without `DATABASE_URL` (pinned in Task 2).

---

### Task 1: Shared Share Meta (`cheaterShareMeta.ts`), Migration `023`, & `db:smoke`

**Files:**
- Create: `src/lib/cheaterShareMeta.ts`
- Test: `src/lib/cheaterShareMeta.test.ts`
- Create: `src/lib/analytics/migrations/023_player_cheater_verdicts.sql`
- Modify: `scripts/db-smoke.ts`

**Interfaces:**
- Consumes: `ReportOutcomeKey` (`@/@types/cheaterReportTypes`)
- Produces:
  - `OUTCOME_CARD_PALETTE: Record<ReportOutcomeKey, { accent: string; badgeBg: string; badgeText: string }>`
  - `OUTCOME_TITLE_KEYS: Record<ReportOutcomeKey, 'veryTrustedTitle' | 'innocentTitle' | 'inconclusiveTitle' | 'suspectTitle' | 'highlySuspectTitle'>`
  - `normalizeCheaterScoreFraction(raw: unknown): number | null`
  - `isAllowedSteamAvatarUrl(url: unknown): url is string`
  - `truncateText(text: string, maxLen: number): string`
  - Migration `023_player_cheater_verdicts.sql` creating `player_cheater_verdicts (steam_id TEXT PRIMARY KEY, score REAL NOT NULL, computed_at TEXT NOT NULL)`
  - `scripts/db-smoke.ts` `EXPECTED_TABLES` entry `'player_cheater_verdicts'`

- [ ] **Step 1: Write failing unit tests in `src/lib/cheaterShareMeta.test.ts`**

Test:
- `normalizeCheaterScoreFraction`: accepts `0`, `0.5`, `0.95`, `1`, legacy `50` → `0.5`, `100` → `1`; rejects `NaN`, `Infinity`, `-0.1`, `101`, `'0.5'`, `null`.
- `isAllowedSteamAvatarUrl`: accepts `https://avatars.steamstatic.com/abc.jpg`, `https://avatars.akamai.steamstatic.com/x.jpg`, `https://avatars.cloudflare.steamstatic.com/x.jpg`, `data:image/png;base64,AAAA`, `data:image/gif;base64,R0lGOD...`; rejects `http://avatars.steamstatic.com/x.jpg`, `https://evil.example/a.jpg`, `javascript:alert(1)`, `data:text/html;base64,...`, `''`, `null`.
- `truncateText`: returns input unchanged when `<= maxLen`, truncates with trailing `…` when `> maxLen`, handles `maxLen <= 1`.
- `OUTCOME_CARD_PALETTE` and `OUTCOME_TITLE_KEYS`: cover all 5 `ReportOutcomes` keys.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec jest --runTestsByPath src/lib/cheaterShareMeta.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/lib/cheaterShareMeta.ts`, create `023_player_cheater_verdicts.sql`, and update `scripts/db-smoke.ts`**

- Implement `src/lib/cheaterShareMeta.ts` with exact exports and palettes from Spec §5.2.
- Create `src/lib/analytics/migrations/023_player_cheater_verdicts.sql` (`CREATE TABLE IF NOT EXISTS player_cheater_verdicts (steam_id TEXT PRIMARY KEY, score REAL NOT NULL, computed_at TEXT NOT NULL);` + commented manual rollback).
- Append `'player_cheater_verdicts'` to `EXPECTED_TABLES` in `scripts/db-smoke.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm exec jest --runTestsByPath src/lib/cheaterShareMeta.test.ts`
Expected: PASS.

---

### Task 2: Verified Verdict DAL (`db.ts`) & Persistence/Revalidation in `POST /api/getCheaterProbability`

**Files:**
- Modify: `src/lib/analytics/types.ts`
- Modify: `src/lib/analytics/db.ts`
- Modify: `src/app/api/getCheaterProbability/route.ts`
- Test: `src/lib/analytics/db.integration.test.ts`
- Test: `src/app/api/getCheaterProbability/route.test.ts`

**Interfaces:**
- Consumes: `normalizeCheaterScoreFraction` (Task 1), `classifyCheaterOutcome` (`@/lib/cheaterOutcomeBands`), migration `023_player_cheater_verdicts.sql` (Task 1).
- Produces:
  - `VerifiedCheaterVerdict` (`{ score: number; outcome: ReportOutcomeKey; computedAt: string }`) in `src/lib/analytics/types.ts`
  - `upsertVerifiedCheaterVerdict(steamId: string, score: number, computedAt?: string): Promise<void>` in `src/lib/analytics/db.ts`
  - `getVerifiedCheaterVerdict(steamId: string, maxAgeDays?: number): Promise<VerifiedCheaterVerdict | null>` in `src/lib/analytics/db.ts`
  - `POST /api/getCheaterProbability` persists verified verdict fail-open and revalidates `/${locale}/player/${targetSteamId}` + `/${locale}/player/${targetSteamId}/opengraph-image` for all `SUPPORTED_LOCALES`.

- [ ] **Step 1: Write failing integration tests in `db.integration.test.ts` and route tests in `getCheaterProbability/route.test.ts`**

In `src/lib/analytics/db.integration.test.ts`:
- Load `023_player_cheater_verdicts.sql` in `beforeAll` and clear `player_cheater_verdicts` in `beforeEach`.
- Add `describe('player_cheater_verdicts against real libSQL', ...)`:
  1. `upsertVerifiedCheaterVerdict` + `getVerifiedCheaterVerdict` round-trips and classifies outcome (`0.72` → `'highlySuspect'`), and overwrites on subsequent upsert (`0.15` → `'veryTrusted'`).
  2. Returns `null` when `computed_at` is older than `maxAgeDays` (e.g. 40 days ago with default 30 days) or when no row exists (Review Focus #5).
  3. Returns `null` / no-ops cleanly when `DATABASE_URL` is unset (Review Focus #5).
  4. Rejects malformed `steamId` or out-of-range `score`.

In `src/app/api/getCheaterProbability/route.test.ts`:
- Mock `next/cache` (`revalidatePath: jest.fn()`) and `../../../lib/analytics/db` (`upsertVerifiedCheaterVerdict: jest.fn().mockResolvedValue(undefined)`).
- Assert successful prediction calls `upsertVerifiedCheaterVerdict('76561198000000000', boostedProbability)` and calls `revalidatePath` for both `/{locale}/player/76561198000000000` and `/{locale}/player/76561198000000000/opengraph-image` across all 8 locales (when `DATABASE_URL` is set).
- Assert fail-open (Review Focus #4): when `upsertVerifiedCheaterVerdict` rejects OR `revalidatePath` throws, `POST` still returns `200` with `cheaterProbability`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/db.integration.test.ts src/app/api/getCheaterProbability/route.test.ts -t "player_cheater_verdicts|verdict"`
Expected: FAIL (`upsertVerifiedCheaterVerdict` undefined).

- [ ] **Step 3: Implement `VerifiedCheaterVerdict`, DAL helpers, and `getCheaterProbability` persistence + revalidation**

- Add `VerifiedCheaterVerdict` to `src/lib/analytics/types.ts`.
- Implement `upsertVerifiedCheaterVerdict` and `getVerifiedCheaterVerdict` in `src/lib/analytics/db.ts` (O(1) PK lookup, `DATABASE_URL` guard, `assertSteamId64`, `normalizeCheaterScoreFraction`, `classifyCheaterOutcome`).
- In `src/app/api/getCheaterProbability/route.ts`, before returning `200`:
  - If `process.env.DATABASE_URL`: run `withTimeout(upsertVerifiedCheaterVerdict(targetSteamId, boostedProbability), 'getCheaterProbability:verdictPersist', 2500)` inside `try/catch` (loud `logRouteError` on error); on success, loop `SUPPORTED_LOCALES` calling `revalidatePath(\`/\${loc}/player/\${targetSteamId}\`)` and `revalidatePath(\`/\${loc}/player/\${targetSteamId}/opengraph-image\`)` inside its own `try/catch`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/db.integration.test.ts src/app/api/getCheaterProbability/route.test.ts`
Expected: PASS.

---

### Task 3: Lightweight OG Identity & Bundled Roboto Fonts (`src/lib/og/`)

**Files:**
- Modify: `src/lib/steamPlayerSummary.ts`
- Modify: `src/lib/getSteamIdentity.ts`
- Create: `src/lib/og/resolveOgPlayerIdentity.ts`
- Test: `src/lib/og/resolveOgPlayerIdentity.test.ts`
- Create: `src/lib/og/fonts/Roboto-Regular.ttf`
- Create: `src/lib/og/fonts/Roboto-Bold.ttf`
- Create: `src/lib/og/ogFonts.ts`
- Test: `src/lib/og/ogFonts.test.ts`
- Modify: `next.config.mjs`

**Interfaces:**
- Consumes: `fetchPlayerSummary`, `getSteamIdentity`, `getPlayerProfile`, `isSteamId64`.
- Produces:
  - `SteamIdentity.avatarFullUrl?: string` (`src/lib/getSteamIdentity.ts`)
  - `OgPlayerIdentity = { steamId: string; nickname: string; avatarUrl: string | null }`
  - `resolveOgPlayerIdentity(steamIdOrVanity: string): Promise<OgPlayerIdentity | null>` (`src/lib/og/resolveOgPlayerIdentity.ts`)
  - `loadOgFonts(): Promise<Array<{ name: 'Roboto'; data: ArrayBuffer; weight: 400 | 700; style: 'normal' }>>` (`src/lib/og/ogFonts.ts`)

- [ ] **Step 1: Write failing unit tests in `resolveOgPlayerIdentity.test.ts` and `ogFonts.test.ts`**

In `src/lib/og/resolveOgPlayerIdentity.test.ts`:
- For 17-digit SteamID64: calls `getSteamIdentity(steamId)` and NEVER calls `getPlayerProfile`; prefers `avatarFullUrl` over `avatarUrl`.
- For non-17-digit vanity slug (e.g. `'s1mple'`): calls `getPlayerProfile('s1mple')` and maps `{ steamId: profile.steamID, nickname: profile.nickname, avatarUrl: profile.avatar.large }`.
- Returns `null` when lookup returns `null`/`undefined` or throws.

In `src/lib/og/ogFonts.test.ts`:
- `loadOgFonts()` resolves 2 fonts (`Roboto` weight `400` and `700`) with non-empty `ArrayBuffer` (`byteLength > 10_000`) and caches the promise across calls.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/lib/og/resolveOgPlayerIdentity.test.ts src/lib/og/ogFonts.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement lightweight identity, fetch & bundle Apache-2.0 Roboto TTFs, implement `ogFonts.ts`, and trace fonts in `next.config.mjs`**

- Add `avatarfull?: unknown` to `SteamPlayerSummary` (`src/lib/steamPlayerSummary.ts`) and `avatarFullUrl?: string` to `SteamIdentity` (`src/lib/getSteamIdentity.ts`, populated from `player.avatarfull` falling back to `avatarmedium`, and `MOCK_AVATAR_URL` in mock mode).
- Implement `src/lib/og/resolveOgPlayerIdentity.ts`.
- Download/bundle full-glyph Apache-2.0 `Roboto-Regular.ttf` and `Roboto-Bold.ttf` (with Latin + Latin-ext + Cyrillic — verify glyph coverage for Cyrillic `Профиль` and Polish `ąęćłńóśźż`!) into `src/lib/og/fonts/`.
- Implement `src/lib/og/ogFonts.ts` reading both TTFs once via `fs.promises.readFile` and converting to `ArrayBuffer`.
- Add `experimental: { outputFileTracingIncludes: { '/[locale]/player/[steamId]/opengraph-image': ['./src/lib/og/fonts/*.ttf'] } }` in `next.config.mjs`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/lib/og/resolveOgPlayerIdentity.test.ts src/lib/og/ogFonts.test.ts src/lib/getSteamIdentity.test.ts next.config.test.ts`
Expected: PASS.

---

### Task 4: Dynamic `opengraph-image.tsx`, `page.tsx` Metadata, & 8-Locale i18n

**Files:**
- Modify: `messages/en.json`, `messages/pt.json`, `messages/es.json`, `messages/fr.json`, `messages/de.json`, `messages/ru.json`, `messages/uk.json`, `messages/pl.json`
- Create: `src/app/[locale]/player/[steamId]/opengraph-image.tsx`
- Test: `src/app/[locale]/player/[steamId]/opengraph-image.test.ts`
- Modify: `src/app/[locale]/player/[steamId]/page.tsx`
- Test: `src/app/[locale]/player/[steamId]/page.test.ts`

**Interfaces:**
- Consumes: `resolveOgPlayerIdentity` + `loadOgFonts` (Task 3), `getVerifiedCheaterVerdict` (Task 2), `OUTCOME_CARD_PALETTE` + `OUTCOME_TITLE_KEYS` + `isAllowedSteamAvatarUrl` + `truncateText` (Task 1).
- Produces:
  - `GET /{locale}/player/{steamId}/opengraph-image` returning `1200×630` `image/png`.
  - Updated `generateMetadata` emitting `twitter.card = 'summary_large_image'`, OG image URL `/{locale}/player/{steamId}/opengraph-image`, and verdict-enriched `description` when a verified verdict exists.
  - All 10 new i18n keys across all 8 `messages/*.json` files.

- [ ] **Step 1: Write failing tests in `opengraph-image.test.ts` and update `page.test.ts`**

In `src/app/[locale]/player/[steamId]/opengraph-image.test.ts` (`@jest-environment node`):
- Mock `resolveOgPlayerIdentity`, `getVerifiedCheaterVerdict`, and `next-intl/server` (`getTranslations` returning real strings from `messages/${locale}.json` so Cyrillic `ru` is exercised end-to-end!).
- Test 1 (Review Focus #3): renders `status === 200`, `Content-Type: image/png`, real PNG magic bytes (`\x89PNG`) for a verdict-present Cyrillic (`ru`) profile offline (mock `global.fetch` to throw if any external font fetch is attempted!).
- Test 2: renders valid PNG for profile-only (`verdict === null`) and for unresolved profile (`identity === null`).
- Test 3: renders valid PNG cleanly when `avatarUrl` is a disallowed host (`https://evil.example/x.png` — skips `<img>` and uses monogram).
- Test 4 (Review Focus #4): degrades cleanly to profile-only PNG when `getVerifiedCheaterVerdict` rejects.

In `src/app/[locale]/player/[steamId]/page.test.ts`:
- Mock `getVerifiedCheaterVerdict`.
- Update existing test: `openGraph.images` points to `[{ url: '/en/player/testuser/opengraph-image', width: 1200, height: 630, alt: expect.stringContaining('TestUser') }]`, `twitter.card === 'summary_large_image'`, `twitter.images === ['/en/player/testuser/opengraph-image']`.
- Add test: when `getVerifiedCheaterVerdict` returns `{ score: 0.72, outcome: 'highlySuspect', computedAt }`, `description` uses `descriptionWithVerdict` containing both nickname and verdict title.
- Add test (Review Focus #4): when `getVerifiedCheaterVerdict` rejects, `generateMetadata` still succeeds with default `description`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/app/[locale]/player/[steamId]/opengraph-image.test.ts src/app/[locale]/player/[steamId]/page.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add 10 i18n keys to all 8 `messages/*.json`, implement `opengraph-image.tsx`, and update `page.tsx`**

- Add `Metadata.Player.descriptionWithVerdict` (`{nickname}`, `{verdict}`) and the 9 `Share.*` keys (`ogCheaterSubtitle`, `ogProfileSubtitle`, `copySummary`, `copyImage`, `imageCopied`, `downloadImage`, `imageDownloaded`, `imageError`, `shareResultLabel`) across all 8 locale files.
- Implement `src/app/[locale]/player/[steamId]/opengraph-image.tsx` (`runtime = 'nodejs'`, `revalidate = 3600`, `size = { width: 1200, height: 630 }`, `contentType = 'image/png'`, `ImageResponse` with bundled Roboto fonts and inline `<svg>` status icon — zero Unicode emojis!).
- Update `src/app/[locale]/player/[steamId]/page.tsx` `generateMetadata` to fetch `getVerifiedCheaterVerdict` with 2000ms `withTimeout` fail-open, enrich `description` when present, point `openGraph.images` / `twitter.images` to the OG route, and set `twitter.card = 'summary_large_image'`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/app/[locale]/player/[steamId]/opengraph-image.test.ts src/app/[locale]/player/[steamId]/page.test.ts`
Expected: PASS.

---

### Task 5: Client Share Helpers (`cheaterShare.ts`) & `ReportBox` UI Integration

**Files:**
- Create: `src/app/components/ReportBox/cheaterShare.ts`
- Test: `src/app/components/ReportBox/cheaterShare.test.ts`
- Modify: `src/app/components/ReportBox/ReportBox.tsx`
- Create: `src/app/components/ReportBox/ReportBox.test.tsx`
- Modify: `src/app/templates/Home/sections/CheaterReport/CheaterReport.tsx`
- Modify: `src/app/templates/Home/Home.tsx`

**Interfaces:**
- Consumes: `OUTCOME_CARD_PALETTE`, `isAllowedSteamAvatarUrl`, `truncateText` (Task 1); `buildPlayerShareUrl`, `buildShareIntentLinks`, `copyTextToClipboard` (`@/app/components/ShareBar/shareLinks`); `XLogoIcon`, `WhatsAppLogoIcon` (`@/app/components/ShareBar/ShareIcons`).
- Produces:
  - `pickTopShareReasons`, `buildCheaterShareText`, `buildCheaterShortShareText`, `renderCheaterCardPng`, `canCopyImageToClipboard`, `copyPngToClipboard`, `downloadPngBlob` in `src/app/components/ReportBox/cheaterShare.ts`.
  - Updated `ReportBox` with optional `{ steamId?: string; nickname?: string; avatarUrl?: string }` props rendering `data-testid="cheater-share-bar"` when `steamId` is non-empty.

- [ ] **Step 1: Write failing unit tests in `cheaterShare.test.ts` and component tests in `ReportBox.test.tsx`**

In `src/app/components/ReportBox/cheaterShare.test.ts`:
- `pickTopShareReasons`: verifies all 5 outcome bands (`highlySuspect`/`suspect` → suspicion; `veryTrusted`/`innocent` → innocence; `inconclusive` → up to 2 suspicion + 1 innocence, filling from remaining side).
- `buildCheaterShareText`: formats header + bullets + URL cleanly; omits bullets when empty; handles empty nickname.
- `buildCheaterShortShareText`: formats compact 1-line verdict string.
- `renderCheaterCardPng` (Review Focus #1): mocks `canvas.getContext('2d')` + `canvas.toBlob`; verifies valid PNG `Blob` returned both when CORS image loads AND when avatar URL is disallowed or image triggers `onerror` (monogram fallback, never rejects).
- `copyPngToClipboard` (Review Focus #2): returns `true` when `ClipboardItem` + `navigator.clipboard.write` succeed; returns `false` when unsupported or `write` rejects.
- 8-locale i18n parity check across `messages/{en,pt,es,fr,de,ru,uk,pl}.json` for `Metadata.Player.descriptionWithVerdict` (`{nickname}`, `{verdict}`) and all 9 new `Share.*` keys.

In `src/app/components/ReportBox/ReportBox.test.tsx`:
- Renders share bar (`data-testid="cheater-share-bar"`) when `steamId` is provided; hides it when `steamId` is omitted.
- Clicking "Copy summary" calls `copyTextToClipboard` with formatted verdict + top reasons + player URL and shows `copied` feedback.
- Clicking "Download PNG" calls `renderCheaterCardPng` and `downloadPngBlob` with sanitized filename `steamreveal-cheater-${steamId}.png`.
- Clicking "Copy image" (Review Focus #2): calls `copyPngToClipboard`; when it returns `false`, automatically falls back to `downloadPngBlob` and shows `imageDownloaded` feedback (never drops the user).
- X and WhatsApp links include encoded verdict title + player URL and use `target="_blank" rel="noopener noreferrer"`.
- Preserves `.bg-purple-900.border-2` + outcome border class on root element.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/app/components/ReportBox/cheaterShare.test.ts src/app/components/ReportBox/ReportBox.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `cheaterShare.ts`, update `ReportBox.tsx`, and wire props in `CheaterReport.tsx` + `Home.tsx`**

- Implement `src/app/components/ReportBox/cheaterShare.ts` per Spec §5.7 (safe Canvas 2D renderer with `loadCorsImage` 1500ms timeout + monogram fallback, word-wrapped bullet lines).
- Update `src/app/components/ReportBox/ReportBox.tsx` adding optional `steamId`, `nickname`, `avatarUrl` props and rendering the compact responsive share bar (`data-testid="cheater-share-bar"`) with busy state, feedback timers cleaned up on unmount, `aria-live="polite"` status text, and X/WhatsApp intent links.
- Pass `steamId={targetInfoJson?.profileInfo?.steamID ?? ''}` and `avatarUrl={targetInfoJson?.profileInfo?.avatar?.large}` from `Home.tsx` → `CheaterReport.tsx` → `ReportBox.tsx`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/app/components/ReportBox/cheaterShare.test.ts src/app/components/ReportBox/ReportBox.test.tsx src/app/templates/Home/sections/CheaterReport/CheaterReport.test.tsx`
Expected: PASS.

---

### Task 6: Full Verification Suite

- [ ] **Step 1: Run lint, typecheck, and full Jest suite**

Run:
1. `pnpm run lint` → Expected: exit 0 (0 errors).
2. `pnpm exec tsc --noEmit` → Expected: exit 0.
3. `pnpm test` → Expected: all Jest suites PASS.

*(Post-implementation deployment note: run `pnpm run db:migrate` against Turso and verify `pnpm run db:smoke` passes BEFORE deploying to production. Leave changes uncommitted unless explicitly instructed to commit.)*
