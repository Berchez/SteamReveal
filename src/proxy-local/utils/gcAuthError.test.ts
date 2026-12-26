/**
 * @jest-environment node
 */
import axios from 'axios';
import {
  GamersClubAuthError,
  classifyGamersClub403,
  describeAuthCause,
} from './gcAuthError';

const makeAxiosError = (
  status: number,
  headers: Record<string, string> = {},
  data: unknown = '',
) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, headers, data },
  });

describe('gcAuthError', () => {
  it('classifies a 403 with x-env-gc header (even with server: cloudflare) as session_expired', () => {
    const err = makeAxiosError(403, {
      'x-env-gc': 'Cluster',
      server: 'cloudflare',
      'content-type': 'application/json; charset=UTF-8',
    });

    expect(axios.isAxiosError(err)).toBe(true);
    expect(classifyGamersClub403(err)).toBe('session_expired');
  });

  it('classifies a 403 with cf-mitigated: challenge as cloudflare_challenge', () => {
    const err = makeAxiosError(403, {
      'cf-mitigated': 'challenge',
      server: 'cloudflare',
    });

    expect(classifyGamersClub403(err)).toBe('cloudflare_challenge');
  });

  it('classifies a 403 with "Just a moment" HTML body as cloudflare_challenge', () => {
    const err = makeAxiosError(
      403,
      { 'content-type': 'text/html' },
      '<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>',
    );

    expect(classifyGamersClub403(err)).toBe('cloudflare_challenge');
  });

  it('classifies an ambiguous 403 without GC or Cloudflare markers as forbidden', () => {
    const err = makeAxiosError(403, {}, '');
    expect(classifyGamersClub403(err)).toBe('forbidden');
  });

  it('returns null for non-403 status codes and non-axios errors', () => {
    expect(classifyGamersClub403(makeAxiosError(500))).toBeNull();
    expect(classifyGamersClub403(makeAxiosError(429))).toBeNull();
    expect(classifyGamersClub403(makeAxiosError(404))).toBeNull();
    expect(classifyGamersClub403(new Error('ETIMEDOUT'))).toBeNull();
    expect(classifyGamersClub403(null)).toBeNull();
  });

  it('constructs GamersClubAuthError with causeKind, statusCode 403, and descriptive message', () => {
    const err = new GamersClubAuthError('session_expired');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('GamersClubAuthError');
    expect(err.causeKind).toBe('session_expired');
    expect(err.statusCode).toBe(403);
    expect(err.message).toBe(describeAuthCause('session_expired'));
  });
});
