/**
 * GamersClub local proxy entrypoint — `pnpm run start:proxy-local`. Same
 * import-side-effect contract as bot-steam/index.ts: importing this module
 * binds the port AND installs global crash handlers, so nothing (tests,
 * Next.js) may ever import it — it only runs when executed directly.
 */
import { loadEnv } from '../lib/env';
import { installCrashHandlers } from '../lib/opsLog';
import { createProxyApp } from './app';
import { resetGcAuthState } from './utils/gcAuthAlerts';
import { setOnCredentialsReloaded } from './utils/gcCredentials';

// Load environment variables before setting up the server. loadEnv() follows
// dotenv semantics: a var already present in the process (shell/CI export)
// is NEVER overwritten by .env, so host-provided values win over the file.
loadEnv();

// Last-resort crash trace (bug-capture net — shared helper, same contract
// as the bot): stderr + durable file, then non-zero exit.
installCrashHandlers('proxy-local');

// Reset alert cooldown & /health auth status automatically whenever .env
// hot-reloads fresh GamersClub cookies.
setOnCredentialsReloaded(() => {
  resetGcAuthState();
});

const app = createProxyApp();
const PORT = process.env.LOCAL_PROXY_PORT || process.env.PORT || '3001';

app.listen(Number(PORT), '0.0.0.0', () => {
  // eslint-disable-next-line no-console
  console.log(
    `[Local Proxy] Standalone server running on http://localhost:${PORT}`,
  );
  // eslint-disable-next-line no-console
  console.log('[Local Proxy] Endpoint active: GET /api/gamersclub/:steamId');
});
