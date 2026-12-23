import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDevDataDir, resolveDevPorts } from "./dev-ports.mjs";
import { createDevSession } from "./dev-proxy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// `npm run dev`      (--electron, the default): the Vite HMR server loaded by the full Electron client.
// `npm run dev:web`  (--web): Vite + the Python backend only, for working in any browser.
// Both listen on the fixed ports in tools/dev-ports.mjs.
function parseMode(argv) {
  const flags = argv.filter((a) => a === "--web" || a === "--electron");
  if (flags.length > 1) throw new Error("Pass either --web or --electron, not both");
  return flags[0] === "--web" ? "web" : "electron";
}

const mode = parseMode(process.argv.slice(2));
const { vite: vitePort, backend: backendPort } = resolveDevPorts(process.env);
const devUrl = `http://127.0.0.1:${vitePort}`;

// Both dev modes share the packaged app's userData directory by default (unless DRUMAIO_DATA_DIR
// is overridden). Avoid mutating the same song from two running instances simultaneously.
// Every child process this run started, at module scope so a failed start can still clean them up.
const children = [];

const dataDir = resolveDevDataDir();

function portInUse(port) {
  return new Promise((res) => {
    const srv = net.createServer();
    srv.once("error", () => res(true));
    srv.listen(port, "127.0.0.1", () => srv.close(() => res(false)));
  });
}

async function waitForHttp(url, proc, label, { accept = () => true, timeoutMs = 60000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc && proc.exitCode !== null) {
      throw new Error(`${label} exited early with code ${proc.exitCode}`);
    }
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
      // For the backend any answer means it is up: 401 is the session guard doing its job.
      if (accept(r)) return;
    } catch {
      // retry until the server is ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function terminate(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((res) => {
    const timer = setTimeout(res, 2000);
    child.once("exit", () => {
      clearTimeout(timer);
      res();
    });
    try {
      child.kill();
    } catch {
      clearTimeout(timer);
      res();
    }
  });
}

/** Forward a child's output line by line, prefixed, so the two servers stay tellable apart. */
function prefix(stream, tag) {
  let pending = "";
  stream?.on("data", (chunk) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) if (line.trim()) console.log(`[${tag}] ${line}`);
  });
  stream?.on("end", () => {
    if (pending.trim()) console.log(`[${tag}] ${pending}`);
  });
}

async function main() {
  for (const [name, port] of [["vite", vitePort], ["backend", backendPort]]) {
    if (await portInUse(port)) {
      // A fixed port is only useful while it is free; name the conflict instead of failing obscurely.
      throw new Error(
        `port ${port} (${name}) is already in use. Stop the other dev server, or set DRUMAIO_DEV_${name.toUpperCase()}_PORT.`,
      );
    }
  }

  const prep = spawnSync(process.execPath, [join(root, "tools/build.mjs"), "--parsers-only"], {
    cwd: root,
    stdio: "inherit",
  });
  if (prep.status !== 0) process.exit(prep.status ?? 1);

  const env = {
    ...process.env,
    DRUMAIO_DATA_DIR: dataDir,
    DRUMAIO_DEV_BACKEND_PORT: String(backendPort),
    DRUMAIO_DEV_VITE_PORT: String(vitePort),
    DRUMAIO_DEV_URL: devUrl,
  };

  mkdirSync(dataDir, { recursive: true });
  const tag = mode === "web" ? "dev:web" : "dev";
  let stopping = false;
  async function shutdown(code) {
    if (stopping) return;
    stopping = true;
    for (const child of children) await terminate(child);
    process.exit(code);
  }
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  // Takes the exit code from the event itself: reading child.exitCode while registering the listener
  // would capture `null` before the child has even had a chance to exit.
  const onExit = (fallback) => (code) => {
    if (!stopping) void shutdown(code ?? fallback);
  };

  // Electron mints and injects its own per-launch secret. Only the browser mode needs the dev session.
  let viteEnv = env;
  let session = null;
  if (mode === "web") {
    session = createDevSession();
    // vite.config.ts is loaded by Vite itself, so the session is handed over through the environment.
    viteEnv = { ...env, DRUMAIO_DEV_SESSION: session };
    console.log(`[${tag}] Vite on ${devUrl} (proxying /api -> 127.0.0.1:${backendPort})`);
    console.log(`[${tag}] data dir: ${dataDir}`);
  } else {
    console.log(`[${tag}] Starting Vite HMR on ${devUrl} (proxying /api -> 127.0.0.1:${backendPort})`);
    console.log(`[${tag}] data dir: ${dataDir}`);
  }

  const vite = spawn(
    process.execPath,
    [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"],
    { cwd: root, env: viteEnv, stdio: "inherit" },
  );
  children.push(vite);
  vite.on("exit", onExit(1));

  const viteReady = waitForHttp(`${devUrl}/@vite/client`, vite, "Vite", {
    accept: (r) => r.ok,
    timeoutMs: 25000,
  });

  if (mode === "web") {
    // Same environment the repository's own `npm run test:python` uses.
    const backend = spawn(
      "uv",
      ["run", "--frozen", "--project", "backend", "python", "scripts/omr_studio.py"],
      {
        cwd: root,
        windowsHide: true,
        env: {
          ...env,
          PORT: String(backendPort),
          DRUMAIO_DATA_DIR: dataDir,
          DRUMAIO_SESSION: session,
          // Python block-buffers piped stdout/stderr; show backend output as it happens.
          PYTHONUNBUFFERED: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(backend);
    prefix(backend.stdout, "backend");
    prefix(backend.stderr, "backend");
    backend.on("exit", onExit(1));

    // Both servers start together; whichever fails first ends the wait instead of blocking on the other.
    await Promise.all([
      viteReady,
      waitForHttp(`http://127.0.0.1:${backendPort}/api/songs`, backend, "backend"),
    ]);
    console.log(`[${tag}] ready -> ${devUrl}`);
    return;
  }

  await viteReady;
  const electron = spawn(process.execPath, [join(root, "node_modules/electron/cli.js"), "."], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  children.push(electron);
  electron.on("exit", onExit(0));
}

void main().catch(async (err) => {
  console.error(`[dev] Failed to start: ${err.message}`);
  // A failed start must not leave a half-started Vite or backend behind on the fixed ports.
  for (const child of children) await terminate(child);
  process.exit(1);
});
