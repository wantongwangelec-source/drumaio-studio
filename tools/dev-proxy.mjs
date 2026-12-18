import { randomBytes } from 'node:crypto';

// Web development mode (`npm run dev:web`).
//
// The packaged app authenticates every /api call with a per-launch secret that Electron injects on
// the wire (`X-Drumaio-Session`). A browser tab has no Electron, so the backend would answer 401 to
// everything. For the dev server only, tools/dev.mjs mints its own token, hands it to the backend as
// DRUMAIO_SESSION and lets the Vite plugin below stamp it onto /api requests as they pass through.
//
// The token never reaches the page (no script, no cookie, no localStorage): it lives in the Vite
// process and on the wire to the loopback backend only. The loopback host/origin checks in
// omr_studio.py still run in front of every request.
//
// ESM on purpose: vite.config.ts is bundled and loaded as ESM, where a dynamic require() is an error.
export const SESSION_HEADER = 'x-drumaio-session';

/** A fresh 32-byte hex secret for one dev-server run. */
export function createDevSession() {
  return randomBytes(32).toString('hex');
}

/**
 * @typedef {import('vite').Plugin} VitePlugin
 */

/**
 * Vite plugin that stamps the dev session onto /api requests before Vite's own proxy forwards them.
 * Returns a plugin without hooks when no session is configured, so Electron mode is untouched.
 *
 * @param {string | undefined} session
 * @returns {VitePlugin}
 */
export function devSessionPlugin(session) {
  const token = typeof session === 'string' && /^[0-9a-f]{64}$/.test(session) ? session : null;
  return {
    name: 'drumaio-dev-session',
    enforce: 'pre',
    configureServer(server) {
      if (!token) return;
      server.middlewares.use('/api', (req, _res, next) => {
        req.headers[SESSION_HEADER] = token;
        next();
      });
    },
  };
}
