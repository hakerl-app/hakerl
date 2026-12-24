import { defineConfig, devices } from "@playwright/test";

import { resolveChromiumExecutable } from "./support/chromium-path.js";

const isCI = Boolean(process.env["CI"]);

// E2E_BASE_URL points the tests at a running system (e.g. the Docker Compose stack on
// http://localhost:8080). Without it Playwright serves the built web app itself.
const externalBaseURL = process.env["E2E_BASE_URL"];
const port = Number(process.env["E2E_PORT"] ?? 4173);
const apiPort = Number(process.env["E2E_API_PORT"] ?? 3100);
const baseURL = externalBaseURL ?? `http://127.0.0.1:${port}`;

/**
 * E2E_BROWSER runs the same tests in another engine: "webkit" (Safari, and the iPhone as
 * "phone") or "firefox" (desktop only: Playwright has no mobile Firefox). The projects keep
 * their names, which the tests go by. The development sandbox has Chromium only; the CI
 * installs the others (.github/workflows/browsers.yml).
 */
const engine = process.env["E2E_BROWSER"] ?? "chromium";
if (!["chromium", "webkit", "firefox"].includes(engine)) {
  throw new Error(`E2E_BROWSER must be chromium, webkit or firefox, not ${engine}`);
}
const DESKTOP = {
  chromium: "Desktop Chrome",
  webkit: "Desktop Safari",
  firefox: "Desktop Firefox",
};

// The size of the phone, e.g. E2E_PHONE=430x873 for the largest iPhone with an island.
const [phoneWidth = 390, phoneHeight = 844] = (process.env["E2E_PHONE"] ?? "")
  .split("x")
  .filter(Boolean)
  .map(Number);

const executablePath = engine === "chromium" ? resolveChromiumExecutable() : undefined;

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  fullyParallel: true,
  // The runner of the CI has two cores for the containers and two browsers: long tests need
  // more than the 30 s that are plenty on a machine of a developer.
  timeout: isCI ? 90_000 : 30_000,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI
    ? [["html", { open: "never", outputFolder: "playwright-report" }], ["github"]]
    : [["list"]],
  use: {
    baseURL,
    locale: "de-AT",
    timezoneId: "Europe/Vienna",
    // Off locally. In CI a trace is recorded only when a failed test is retried.
    trace: isCI ? "on-first-retry" : "off",
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices[DESKTOP[engine as keyof typeof DESKTOP]],
        // Safari and Firefox are measured at the same density as Chrome.
        deviceScaleFactor: 1,
        viewport: { width: 1280, height: 800 },
      },
    },
    ...(engine === "firefox"
      ? []
      : [
          {
            name: "phone",
            use: {
              ...devices[engine === "webkit" ? "iPhone 15" : "Pixel 7"],
              viewport: { width: phoneWidth, height: phoneHeight },
              screen: { width: phoneWidth, height: phoneHeight },
            },
          },
        ]),
  ],
  ...(externalBaseURL
    ? {}
    : {
        // Local run: the built API on its own database plus the built web app, on one origin.
        // Run `pnpm build` first (`pnpm test:e2e` does).
        webServer: [
          {
            command: "node scripts/start-api.mjs",
            url: `http://127.0.0.1:${apiPort}/api/health`,
            reuseExistingServer: !isCI,
            timeout: 120_000,
          },
          {
            command: `pnpm --filter @hakerl/web exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
            url: baseURL,
            env: { API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` },
            reuseExistingServer: !isCI,
            timeout: 60_000,
          },
        ],
      }),
});
