import http from "node:http";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { resolveDevPorts } from "./tools/dev-ports.mjs";
import { devSessionPlugin } from "./tools/dev-proxy.mjs";

// Fixed local development ports live in tools/dev-ports.mjs so this config, tools/dev.mjs and the
// docs cannot drift apart. An explicit DRUMAIO_DEV_*_PORT in the environment still wins.
const { vite: vitePort, backend: backendPort } = resolveDevPorts(process.env);
const backendTarget = `http://127.0.0.1:${backendPort}`;

// Reuse persistent loopback sockets to uvicorn; avoids per-request TCP handshake / TIME_WAIT
// jitter on Windows when audio samples, bar crops, and status checks pass through Vite's proxy.
const backendProxyAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 32,
});

export default defineConfig({
  root: resolve(__dirname, "web"),
  plugins: [
    react(),
    // Browser-only dev mode (`npm run dev:web`) stamps a dev session onto /api requests before the
    // proxy below forwards them. Electron mode sets no session and injects its own secret instead.
    devSessionPlugin(process.env.DRUMAIO_DEV_SESSION) as Plugin,
  ],
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "lucide-react",
      "vexflow",
      "@base-ui/react/dialog",
      "@base-ui/react/tooltip",
      "@base-ui/react/slider",
      "@base-ui/react/switch",
      "@base-ui/react/tabs",
      "@base-ui/react/separator",
      "@base-ui/react/scroll-area",
    ],
  },
  server: {
    host: "127.0.0.1",
    port: vitePort,
    strictPort: false,
    warmup: {
      clientFiles: ["./src/main.tsx", "./src/App.tsx"],
    },
    watch: {
      ignored: [
        "**/backend/**",
        "**/build/**",
        "**/dist/**",
        "**/runtime/**",
        "**/music/**",
        "**/.cache/**",
        "**/.dev-web-data/**",
        "**/coverage/**",
        "**/tests/**",
      ],
    },
    proxy: {
      "/api": {
        target: backendTarget,
        changeOrigin: false,
        agent: backendProxyAgent,
      },
    },
  },
  build: {
    outDir: resolve(__dirname, "build/web"),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          "base-ui": ["@base-ui/react"],
          vexflow: ["vexflow"],
        },
      },
    },
  },
});
