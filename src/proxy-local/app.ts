import express, { type Express, type Request, type Response } from 'express';
import { writeOpsLog } from '../lib/opsLog';
import { sanitizeError } from '../lib/sanitizeError';
import { isSteamId64 } from '../lib/steamId';
import {
  getGcAuthHealth,
  handleGcAuthFailure,
  recordGcAuthSuccess,
} from './utils/gcAuthAlerts';
import {
  scrapeGamersClubBan,
  scrapeGamersClubNameWithStatus,
} from './utils/scrapeGamersClubName';

export const createProxyApp = (): Express => {
  const app = express();

  app.use(express.json());

  // Endpoint: GET /api/gamersclub/:steamId
  app.get('/api/gamersclub/:steamId', async (req: Request, res: Response) => {
    const { steamId } = req.params;
    const allowScrape = req.query.allowScrape !== 'false';

    // Public endpoint (Cloudflare tunnel): shape-gate BEFORE the steamId
    // reaches the scraper URL or the ops log.
    if (!isSteamId64(steamId)) {
      return res.status(400).json({ error: 'Invalid steamId parameter' });
    }

    try {
      // eslint-disable-next-line no-console
      console.log(
        `[Local Proxy] Fetching GamersClub status for Steam ID: ${steamId} (allowScrape: ${allowScrape})`,
      );

      let name: string | null = null;
      let notFound = false;
      let banned = false;
      let banReason: string | null = null;
      let sessions: number | null = null;

      const includeBan = req.query.includeBan === 'true';

      if (includeBan) {
        const banProfile = await scrapeGamersClubBan(steamId);
        if (banProfile.authError) {
          handleGcAuthFailure(banProfile.authError, steamId).catch(() => {});
          return res.status(403).json({
            error: 'GamersClub authentication expired',
            code: 'GC_AUTH_EXPIRED',
            cause: banProfile.authError.cause,
          });
        }
        if (banProfile.liveScraped) {
          recordGcAuthSuccess();
        }
        name = banProfile.name;
        banned = banProfile.banned;
        banReason = banProfile.banReason;
        sessions = banProfile.sessions;
      } else {
        const result = await scrapeGamersClubNameWithStatus(
          steamId,
          allowScrape,
        );
        if (result.authError) {
          handleGcAuthFailure(result.authError, steamId).catch(() => {});
          // Preserve stale-cache UX when we already have a cached answer;
          // fail loudly with 403 on uncached misses so downstream marks
          // unavailable=true and skips the 3-day cache.
          if (result.name === null && !result.notFound) {
            return res.status(403).json({
              error: 'GamersClub authentication expired',
              code: 'GC_AUTH_EXPIRED',
              cause: result.authError.cause,
            });
          }
        } else if (result.liveScraped) {
          recordGcAuthSuccess();
        }
        name = result.name;
        notFound = result.notFound;
      }

      return res.status(200).json({
        steamId,
        name,
        notFound,
        banned,
        banReason,
        sessions,
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(
        `[Local Proxy] Scraping error for Steam ID ${steamId}:`,
        error,
      );
      writeOpsLog('proxy-local', 'error', 'GamersClub scrape failed', {
        steamId,
        error: sanitizeError(error),
      });
      return res.status(500).json({
        error: 'Failed to scrape GamersClub name',
        details: sanitizeError(error),
      });
    }
  });

  // Health check endpoint (always HTTP 200 for uptime probes; auth block
  // exposes GamersClub cookie health without leaking secrets).
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      auth: getGcAuthHealth(),
    });
  });

  return app;
};

export default createProxyApp;
