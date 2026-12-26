import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { errorResponse } from '@/lib/apiError';
import timingSafeEqualStrings from '@/lib/timingSafeEqualStrings';
import logRouteError from '@/lib/logRouteError';
import { sanitizeError } from '@/lib/sanitizeError';
import { createRateLimiter, getRequestIp } from '@/lib/rateLimit';
import { recordSearch, consumeAntiLoopToken, hashAntiLoopToken } from '@/lib/analytics/db';
import { isCrawlerUserAgent } from '@/lib/analytics/crawlerTraffic';
import { readSearcherSteamId } from '@/lib/watch/searcherAttribution';
import { enqueueWatchNotification } from '@/lib/analytics/watchNotify';
import { parseRecordBody } from '@/app/api/analytics/input';
import { malformedBodyResponse } from '@/app/api/analytics/malformedBody';
import redactBodyForLog from '@/app/api/analytics/redactBody';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const MAX_ANTI_LOOP_TOKEN_LENGTH = 128;
const writeRateLimiter = createRateLimiter(
  RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_MAX,
);

/**
 * Records a finished search straight into the Turso analytics DB.
 *
 * This used to forward to the local proxy via LOCAL_PROXY_URL, which only
 * happened because the store was a local file. The storage is Turso now
 * (DATABASE_URL/DATABASE_TOKEN), so the write happens here, inside the
 * Vercel function itself — the proxy's /api/analytics/* endpoints have been
 * retired.
 *
 * Best-effort: without DATABASE_URL (e.g. an env that lacks Turso) it
 * returns the same `{ id: null, skipped: true }` shape as before, so
 * callers never mistake a skip for a real record id. Ordering note
 * (deliberate): the body is parsed BEFORE the DATABASE_URL skip — the
 * anti-loop consume below needs the parsed steamId, and a malformed
 * body is a client bug regardless of DB presence (400), while VALID
 * searches still get the skip shape in DB-less envs.
 *
 * Path: src/app/api/recordAnalytics/route.ts
 */

export const revalidate = 0;

// Remote Turso URLs (libsql://, https://) use @libsql/client's pure-JS hrana
// transport — no native binary is loaded on this path. It still assumes the
// full Node server (WebSocket/fetch, real I/O), so keep `runtime = 'nodejs'`.
export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405, 'METHOD_NOT_ALLOWED');
  }

  let body;
  try {
    // A validated skip is owner-invoked (it requires sharing the skip secret)
    // and does no DB writes — check it BEFORE the public per-IP write cap so a
    // heavy owner session never 429s itself. An invalid password falls through
    // to the limiter below, so brute-forcing the secret stays throttled.
    const skipHeader = req.headers.get('x-analytics-skip-password');
    if (
      process.env.ANALYTICS_SKIP_PASSWORD &&
      skipHeader !== null &&
      timingSafeEqualStrings(skipHeader, process.env.ANALYTICS_SKIP_PASSWORD)
    ) {
      // Keep the same shape as the "no DATABASE_URL" skip below —
      // `id: null` so callers never mistake a skip for a real record id.
      return NextResponse.json({ id: null, skipped: true }, { status: 200 });
    }

    // Crawler exclusion BEFORE the limiter (same position as the owner
    // skip above): link-preview bots (Facebook/Twitter/Slack/Discord
    // unfurlers) and search-engine spiders sometimes replay the beacon,
    // and their hits are not human searches — recording them pollutes the
    // dashboard with phantom profiles. Denylist only (isCrawlerUserAgent):
    // unknown/empty UAs still record, so curl, node smoke scripts and
    // privacy-stripped browsers are unaffected. Same skip shape as the
    // owner skip — without a record id the client can't attach
    // cheater/backfill rows either, so nothing orphans. Deliberately
    // silent (no log): crawler hits are routine internet background noise.
    if (isCrawlerUserAgent(req.headers.get('user-agent'))) {
      return NextResponse.json({ id: null, skipped: true, reason: 'bot' }, { status: 200 });
    }

    // Public endpoint (the client posts fire-and-forget), so cap writes per IP:
    // one search emits 1-3 records, and 30/min is far above that. Cheap cost
    // abatement against a Turso row-write bill.
    if (writeRateLimiter.isRateLimited(getRequestIp(req))) {
      return errorResponse('Too many requests.', 429, 'RATE_LIMITED');
    }

    // Isolated parse: ONLY a req.json() failure maps to the benign-noise
    // 400+warn. A SyntaxError from anywhere below (parser, DAL, downstream
    // JSON handling) is a genuine bug and stays on the loud 500 path.
    try {
      body = await req.json();
    } catch (parseError) {
      return malformedBodyResponse('recordAnalytics', parseError);
    }

    // Parse the body first to get the steamId for anti-loop token validation
    const parsedInput = parseRecordBody(body);
    if (!parsedInput) {
      return errorResponse('Invalid request body.', 400, 'INVALID_REQUEST');
    }

    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) {
      // Analytics is best-effort: without Turso configured we just skip
      // recording instead of failing the search. Do this before anti-loop
      // validation so a missing DB never turns into a 500.
      return NextResponse.json({ id: null, skipped: true }, { status: 200 });
    }

    // Anti-loop suppression, single round trip: the client sends the RAW
    // token from the bot-generated player-page link; only its hash is
    // compared here. consumeAntiLoopToken re-checks the same predicate
    // (steamId + hash + unexpired) atomically, so a separate validate
    // read would be a TOCTOU round trip that proves nothing — branch on
    // the consume result directly. A token the bot never issued (including
    // a hand-crafted one) simply fails and the search records normally:
    // there is no bypass to forge, because suppression requires a
    // server-issued secret. Deliberately silent on failure (no log):
    // stale/double-clicked links are normal user behavior, not errors.
    const antiLoopToken = body?.antiLoopToken;
    if (
      typeof antiLoopToken === 'string' &&
      antiLoopToken.length > 0 &&
      antiLoopToken.length <= MAX_ANTI_LOOP_TOKEN_LENGTH
    ) {
      // Fail-open by design: loop suppression is a secondary feature —
      // a sick DB must degrade to "record normally", never 500 a plain
      // search. (Same contract as the notify hook's defensive .catch
      // below; the consume itself stays atomic inside the DAL. A false
      // return is normal — stale/double-clicked links — and stays silent
      // as before; only a THROW logs.)
      // Accepted residual of that fail-open: if the consume throws while
      // the record succeeds, a bot-link search records AND notifies once
      // (a single-cycle loop). The 24h notify cooldown bounds it to one
      // spurious notice per day — strictly better than dropping real
      // searches on a DB blip.
      let consumed = false;
      try {
        consumed = await consumeAntiLoopToken(
          parsedInput.profile.steamId,
          hashAntiLoopToken(antiLoopToken),
        );
      } catch (antiLoopError) {
        logRouteError(
          'recordAnalytics',
          `anti-loop consume failed (fail-open): ${sanitizeError(antiLoopError)}`,
          { steamId: parsedInput.profile.steamId },
        );
      }
      if (consumed) {
        return NextResponse.json({ id: null, skipped: true, reason: 'anti_loop' }, { status: 200 });
      }
    }

    const record = await recordSearch({
      ...parsedInput,
      // Searcher identity for "my search history": resolved here from the
      // sealed session cookie (never from the body — forgeable). Fail-open
      // to anonymous (null): a sick session store must degrade to an
      // unattributed search, never 500 a plain search or 401 a guest.
      searcherSteamId: await readSearcherSteamId(cookies()),
    });

    // WB-12 notify hook: AWAITED deliberately, not fire-and-forget.
    // Reason: this repo pins Next 14.2, whose next/server exports no
    // after()/waitUntil (verified against the installed package) — a
    // floating promise may never run after a serverless function returns,
    // which would silently lose core-product notifications. Awaiting only
    // the enqueue (indexed reads + one insert, ms-scale) never gates Steam
    // delivery (bot-owned, asynchronous, retry/deadline-driven), and the
    // hook never rejects, so the response can neither wait on delivery
    // nor fail with the pipeline. The analytics beacon itself is
    // fire-and-forget client-side — nothing blocks on this response.
    // The .catch below is defensive-only (contract: never rejects), kept
    // because the alternative failure mode would be a 500 on analytics.
    await enqueueWatchNotification(parsedInput.profile.steamId, record.id, {
      error: (message: string) =>
        logRouteError('recordAnalytics', message, {
          steamId: parsedInput.profile.steamId,
        }),
    }).catch((error: unknown) => {
      logRouteError('recordAnalytics', sanitizeError(error), {
        steamId: parsedInput.profile.steamId,
      });
    });

    // `id` lets the client attach a cheater-probability score to this same
    // search later, via /api/recordAnalytics/cheater.
    return NextResponse.json({ ok: true, id: record.id }, { status: 200 });
  } catch (error) {
    logRouteError('recordAnalytics', sanitizeError(error), {
      body: redactBodyForLog(body),
    });
    return errorResponse(
      'Internal server error while recording analytics.',
      500,
      'INTERNAL_ERROR',
    );
  }
}
