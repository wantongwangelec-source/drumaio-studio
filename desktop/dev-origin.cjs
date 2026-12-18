'use strict';

function resolveDevConfig({ isPackaged, env = process.env }) {
  if (isPackaged) {
    return { devOrigin: null, backendPort: null };
  }
  let devOrigin = null;
  const rawUrl = typeof env.DRUMAIO_DEV_URL === 'string' ? env.DRUMAIO_DEV_URL.trim() : '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      if (parsed.protocol === 'http:' && isLoopback && !parsed.username && !parsed.password) {
        devOrigin = parsed.origin;
      }
    } catch {
      devOrigin = null;
    }
  }
  let backendPort = null;
  const rawPort = Number(env.DRUMAIO_DEV_BACKEND_PORT);
  if (Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535) {
    backendPort = rawPort;
  }
  return { devOrigin, backendPort };
}

module.exports = { resolveDevConfig };
