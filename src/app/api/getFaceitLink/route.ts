import { NextResponse } from 'next/server';
import axios from 'axios';
import { errorResponse } from '@/lib/apiError';
import logRouteError from '@/lib/logRouteError';
import { createRateLimiter, getRequestIp } from '@/lib/rateLimit';

export const revalidate = 0;

const STEAM64_ID_REGEX = /^\d{17}$/;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
const rateLimiter = createRateLimiter(RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX);

export async function GET(req: Request) {
  const ip = getRequestIp(req);
  if (rateLimiter.isRateLimited(ip)) {
    return errorResponse(
      'Too many requests. Try again later.',
      429,
      'RATE_LIMITED',
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const steamID = searchParams.get('steamID');

    if (!steamID || !STEAM64_ID_REGEX.test(steamID)) {
      return errorResponse(
        'steamID is required and must be a valid Steam64 ID.',
        400,
        'INVALID_REQUEST',
      );
    }

    const faceitApiKey = process.env.FACEIT_API_KEY?.trim() ?? '';
    if (!faceitApiKey) {
      logRouteError(
        'getFaceitLink',
        new Error('FACEIT_API_KEY is not configured.'),
      );
      return errorResponse(
        'FACEIT lookup is temporarily unavailable.',
        503,
        'UPSTREAM_ERROR',
      );
    }

    const url = `https://open.faceit.com/data/v4/players?game=cs2&game_player_id=${encodeURIComponent(steamID)}`;

    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${faceitApiKey}`,
      },
      validateStatus: () => true,
      timeout: 5000,
    });

    if (response.status === 404) {
      return errorResponse(
        'No FACEIT profile found for this SteamID.',
        404,
        'NOT_FOUND',
      );
    }

    if (response.status >= 400) {
      logRouteError(
        'getFaceitLink',
        new Error(`FACEIT API returned status ${response.status}`),
        { steamID, status: response.status },
      );
      return errorResponse(
        'Error querying the FACEIT API.',
        502,
        'UPSTREAM_ERROR',
      );
    }

    const { data } = response;

    return NextResponse.json(
      {
        faceitLink: data?.faceit_url?.replace('{lang}', 'en'),
        nickname: data?.nickname,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      logRouteError('getFaceitLink', error);
      return errorResponse('Malformed JSON body.', 400, 'INVALID_REQUEST');
    }

    logRouteError('getFaceitLink', error);
    return errorResponse('Internal server error.', 500, 'INTERNAL_ERROR');
  }
}
