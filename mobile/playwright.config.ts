import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:4187",
    viewport: { width: 393, height: 852 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node --experimental-strip-types ../scripts/preview.mjs --empty",
    url: "http://127.0.0.1:4187",
    reuseExistingServer: false,
  },
});
