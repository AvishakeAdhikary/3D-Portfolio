import { defineConfig, devices } from "@playwright/test";
import { LOW_SPEC_LAUNCH } from "./lowspec.mjs";

const PORT = 4173;

export default defineConfig({
  testDir: ".",
  testMatch: /\.spec\.mjs$/,
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1, // one software-GL city at a time: parallel runs would measure each other
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}/3D-Portfolio/`,
    viewport: { width: 1366, height: 768 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium-lowspec", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 }, launchOptions: LOW_SPEC_LAUNCH } }],
  webServer: {
    command: `node serve.mjs .. ${PORT} /3D-Portfolio/`,
    url: `http://localhost:${PORT}/3D-Portfolio/`,
    reuseExistingServer: !process.env.CI,
  },
});
