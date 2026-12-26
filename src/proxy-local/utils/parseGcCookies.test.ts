/**
 * @jest-environment node
 */
import { parseGcCookies } from './parseGcCookies';

describe('parseGcCookies', () => {
  it('parses Edge/Chrome DevTools Cookies TSV with UTF-8 BOM, CRLF, and ISO expiry', () => {
    const raw = [
      '\uFEFFi18next\tplayer\tgamersclub.com.br\t/\tSession\t13\t\t\tStrict',
      'language\tpt-br\t.gamersclub.com.br\t/\t2027-11-26T01:55:24.685Z\t13',
      'gclubsess\t04ab5e1106898fe5563e20026abddb76\t.gamersclub.com.br\t/\t2027-01-01T20:41:21.863Z\t41\t✓\t✓\tLax',
      'gcid:accessToken\teyJ0eXAi.payload.sig\t.gamersclub.com.br\t/\t2026-12-25T21:41:21.863Z\t231',
      'cf_clearance\tCsJWa0s3cOXAsg2nRmFWL5xr_test-123.456\t.gamersclub.com.br\t/\t2027-12-25T20:53:34.965Z\t1171\t✓\t✓\tNone',
    ].join('\r\n');

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: '04ab5e1106898fe5563e20026abddb76',
        cfClearance: 'CsJWa0s3cOXAsg2nRmFWL5xr_test-123.456',
        sessionExpiresAt: '2027-01-01T20:41:21.863Z',
      },
    });
  });

  it('prefers the .gamersclub.com.br row when duplicate gclubsess rows exist in TSV', () => {
    const raw = [
      'gclubsess\tother_domain_val\texample.com\t/\tSession',
      'gclubsess\tvalid_gc_sess_123\t.gamersclub.com.br\t/\t2027-01-01T00:00:00.000Z',
      'gclubsess\ttrailing_other_val\tsub.other.com\t/\tSession',
      'cf_clearance\tvalid_cf_token_456\t.gamersclub.com.br\t/\tSession',
    ].join('\n');

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'valid_gc_sess_123',
        cfClearance: 'valid_cf_token_456',
        sessionExpiresAt: '2027-01-01T00:00:00.000Z',
      },
    });
  });

  it('parses a Cookie HTTP header string', () => {
    const raw =
      'Cookie: language=pt-br; gclubsess=abc123def456; cf_clearance=xyz_789-000; foo=bar';

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'abc123def456',
        cfClearance: 'xyz_789-000',
        sessionExpiresAt: null,
      },
    });
  });

  it('parses .env / KEY=VALUE lines with or without quotes', () => {
    const raw = [
      'GAMERSCLUB_SESSION_COOKIE="sess_val_123"',
      "GAMERSCLUB_CF_CLEARANCE='cf_val_456'",
    ].join('\n');

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'sess_val_123',
        cfClearance: 'cf_val_456',
        sessionExpiresAt: null,
      },
    });
  });

  it('parses gclubsess= and cf_clearance= key-value lines', () => {
    const raw = 'gclubsess=sess_plain\ncf_clearance=cf_plain\n';

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'sess_plain',
        cfClearance: 'cf_plain',
        sessionExpiresAt: null,
      },
    });
  });

  it('returns an error naming missing cookies on empty or incomplete input', () => {
    const emptyRes = parseGcCookies('   ');
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) {
      expect(emptyRes.error).toMatch(/empty/i);
    }

    const noCf = parseGcCookies('gclubsess=only_session');
    expect(noCf.ok).toBe(false);
    if (!noCf.ok) {
      expect(noCf.error).toContain('cf_clearance');
      expect(noCf.error).not.toContain('only_session');
    }

    const noSess = parseGcCookies('cf_clearance=only_cf');
    expect(noSess.ok).toBe(false);
    if (!noSess.ok) {
      expect(noSess.error).toContain('gclubsess');
      expect(noSess.error).not.toContain('only_cf');
    }
  });

  it('does not let a trailing empty or invalid row overwrite an earlier valid cookie in TSV or Cookie header', () => {
    const tsv = [
      'gclubsess\tvalid_sess_first\t.gamersclub.com.br\t/\t2027-01-01T00:00:00.000Z',
      'gclubsess\t\t.gamersclub.com.br\t/\tSession',
      'gclubsess\tinvalid value with spaces\t.gamersclub.com.br\t/\tSession',
      'cf_clearance\tvalid_cf_first\t.gamersclub.com.br\t/\tSession',
      'cf_clearance\t\t.gamersclub.com.br\t/\tSession',
    ].join('\n');

    expect(parseGcCookies(tsv)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'valid_sess_first',
        cfClearance: 'valid_cf_first',
        sessionExpiresAt: '2027-01-01T00:00:00.000Z',
      },
    });

    const header =
      'Cookie: gclubsess=valid_header_sess; gclubsess=; cf_clearance=valid_header_cf; cf_clearance=';
    expect(parseGcCookies(header)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'valid_header_sess',
        cfClearance: 'valid_header_cf',
        sessionExpiresAt: null,
      },
    });
  });

  it('parses multiline .env snippets even when GAMERSCLUB_USER_AGENT contains semicolons', () => {
    const raw = [
      'GAMERSCLUB_SESSION_COOKIE="sess_env_123"',
      'GAMERSCLUB_USER_AGENT="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/152.0.0.0"',
      'GAMERSCLUB_CF_CLEARANCE="cf_env_456"',
    ].join('\n');

    expect(parseGcCookies(raw)).toEqual({
      ok: true,
      cookies: {
        sessionCookie: 'sess_env_123',
        cfClearance: 'cf_env_456',
        sessionExpiresAt: null,
      },
    });
  });

  it('rejects cookie values with whitespace, quotes, semicolons, or control chars without echoing secrets', () => {
    const withSpace = parseGcCookies(
      'gclubsess\tbad value secret123\t.gamersclub.com.br\ncf_clearance\tok_cf\t.gamersclub.com.br',
    );
    expect(withSpace.ok).toBe(false);
    if (!withSpace.ok) {
      expect(withSpace.error).toContain('gclubsess');
      expect(withSpace.error).not.toContain('secret123');
    }

    const withSemicolon = parseGcCookies(
      'gclubsess\tok_sess\t.gamersclub.com.br\ncf_clearance\tbad;cf_secret\t.gamersclub.com.br',
    );
    expect(withSemicolon.ok).toBe(false);
    if (!withSemicolon.ok) {
      expect(withSemicolon.error).toContain('cf_clearance');
      expect(withSemicolon.error).not.toContain('cf_secret');
    }
  });
});
