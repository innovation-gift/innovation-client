import { defineConfig } from "@playwright/test";
const port = process.env.OFFLINE_TEST_PORT ?? "47330";
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: ".",
  testMatch: "offline.spec.ts",
  timeout: 180000,
  outputDir: "../test-results/offline",
  use: {
    baseURL,
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    viewport: { width: 393, height: 852 },
    reducedMotion: "reduce",
  },
  webServer: {
    command: "bun run serve:offline",
    cwd: "..",
    env: { PORT: port },
    url: baseURL,
    reuseExistingServer: false,
  },
});
