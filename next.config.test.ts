/**
 * Guards the next/image delivery contract for Steam avatar CDN hosts.
 *
 * Why this exists: SiteNavMenu renders next/image with avatarUrl straight
 * from the Steam Web API (avatars.steamstatic.com). A domain missing from
 * images.domains fails at RUNTIME for every logged-in user with a real
 * avatar — and neither test layer can catch it: Jest/jsdom never runs
 * next/image optimization, and the e2e suite runs DEV_TEST_MODE, which
 * serves a data: URI mock avatar. This test pins the allowlist so
 * removing the host breaks the build instead of production logins.
 *
 * The allowlist only matters while the images go through the optimizer.
 * This deployment cannot use it (Vercel answers every /_next/image request
 * with HTTP 402 - image optimization is not in the plan/quota), so the
 * images are served unoptimized and the second assertion below keeps
 * that explicit: if someone re-enables the optimizer, the allowlist has
 * to be complete again BEFORE the first 402-free request goes out.
 *
 * If the images config ever migrates to remotePatterns, update the
 * reader below (fail LOUD here, not silently).
 */
import fs from 'fs';
import path from 'path';

// Every Steam avatar CDN host the app can render today: the live API
// serves avatars.steamstatic.com (the only host ever observed — see the
// mock fixtures and the layout preconnect); mock mode serves data: URIs,
// which need no allowlist entry.
const STEAM_AVATAR_HOSTS = ['avatars.steamstatic.com'];

const readNextConfig = (): string =>
  fs.readFileSync(path.join(__dirname, 'next.config.mjs'), 'utf8');

const readImageDomains = (): string[] => {
  const source = readNextConfig();
  // Scoped to the images: block (a bare /domains:/ would also match an
  // unrelated key like i18n.domains), and stopped at the first ] INSIDE
  // that block (no nested arrays live there).
  const match = /images\s*:\s*\{[^}]*?domains\s*:\s*\[([^\]]*)\]/.exec(
    source,
  );
  if (match === null) {
    throw new Error(
      'next.config.mjs has no images.domains array — did the config migrate to remotePatterns? Update this guard.',
    );
  }
  const quoted = match[1].match(/['"][^'"]+['"]/g) ?? [];
  return quoted.map((q) => q.slice(1, -1));
};

describe('next/image remote allowlist (Steam avatars)', () => {
  it('allows every Steam avatar CDN host the app can render', () => {
    expect(readImageDomains()).toEqual(
      expect.arrayContaining(STEAM_AVATAR_HOSTS),
    );
  });

  it('does not route images through the optimizer this deployment cannot pay for', () => {
    // /_next/image answers 402 in production (the optimizer is not in the
    // plan), so every image must be delivered unoptimized. If the plan ever
    // includes image optimization, flip this back to false AND keep the
    // allowlist assertion above green.
    expect(/images\s*:\s*\{[^}]*?unoptimized\s*:\s*true/.test(readNextConfig())).toBe(
      true,
    );
  });
});

describe('global security headers', () => {
  it.each([
    ['X-Frame-Options', 'SAMEORIGIN'],
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  ])('sets %s: %s on /(.*)', (key, value) => {
    const source = readNextConfig();
    const globalBlockMatch =
      /source\s*:\s*['"]\/\(\.\*\)['"][\s\S]*?headers\s*:\s*\[([\s\S]*?)\]/.exec(
        source,
      );
    expect(globalBlockMatch).not.toBeNull();
    const block = globalBlockMatch ? globalBlockMatch[1] : '';
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(
      new RegExp(
        `key\\s*:\\s*['"]${escapedKey}['"][\\s\\S]*?value\\s*:\\s*['"]${escapedValue}['"]`,
      ).test(block),
    ).toBe(true);
  });
});
