// Fixed local development ports. They are constants (not "find a free port") so that a browser tab,
// a debugger and the docs can all agree on one URL across restarts. An explicit value in the
// environment still wins, which is what keeps two checkouts side by side workable.
import { homedir } from "node:os";
import path from "node:path";

/** @typedef {{ readonly vite: number, readonly backend: number }} DevPorts */

/** @type {DevPorts} */
export const DEV_PORTS = Object.freeze({ vite: 5173, backend: 8731 });

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null;
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {DevPorts}
 */
export function resolveDevPorts(env = process.env) {
  return {
    vite: validPort(env.DRUMAIO_DEV_VITE_PORT) ?? DEV_PORTS.vite,
    backend: validPort(env.DRUMAIO_DEV_BACKEND_PORT) ?? DEV_PORTS.backend,
  };
}

/**
 * Default both `npm run dev` and `npm run dev:web` to the packaged app's userData directory
 * unless `DRUMAIO_DATA_DIR` is explicitly provided for isolated QA.
 */
export function resolveDevDataDir({
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  appName = "Drumaio Studio",
} = {}) {
  const pathImpl = platform === "win32" ? path.win32 : path.posix;
  const override = env.DRUMAIO_DATA_DIR?.trim();
  if (override) return pathImpl.resolve(override);
  if (platform === "win32") {
    return pathImpl.join(env.APPDATA || pathImpl.join(homeDir, "AppData", "Roaming"), appName);
  }
  if (platform === "darwin") {
    return pathImpl.join(homeDir, "Library", "Application Support", appName);
  }
  return pathImpl.join(env.XDG_CONFIG_HOME || pathImpl.join(homeDir, ".config"), appName);
}
