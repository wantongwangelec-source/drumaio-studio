import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    // Intel macOS CI runners can take over ten times as long as a developer machine.
    testTimeout: 20000,
    environment: "jsdom",
    globals: true,
    setupFiles: [resolve(__dirname, "web/src/test/setup.ts")],
    include: ["web/src/**/*.test.{ts,tsx}"],
  },
});
