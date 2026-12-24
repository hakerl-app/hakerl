import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { chromium } from "@playwright/test";

const SHELL_DIR = /^chromium_headless_shell-(\d+)$/;

/** Newest pre-installed headless shell in PLAYWRIGHT_BROWSERS_PATH, whatever its revision. */
function findPreinstalledHeadlessShell(): string | undefined {
  const browsersPath = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (!browsersPath || browsersPath === "0" || !existsSync(browsersPath)) return undefined;
  const revisions = readdirSync(browsersPath)
    .map((name) => ({ name, revision: Number(SHELL_DIR.exec(name)?.[1] ?? Number.NaN) }))
    .filter((entry) => !Number.isNaN(entry.revision))
    .sort((a, b) => b.revision - a.revision);
  for (const { name } of revisions) {
    const revisionDir = join(browsersPath, name);
    for (const platformDir of readdirSync(revisionDir)) {
      const executable = join(revisionDir, platformDir, "chrome-headless-shell");
      if (platformDir.startsWith("chrome-headless-shell-") && existsSync(executable))
        return executable;
    }
  }
  return undefined;
}

/**
 * Decides which Chromium binary the tests launch. `undefined` means: the browser that belongs to
 * the installed Playwright version (the normal case, and the only one allowed in CI).
 *
 * 1. E2E_CHROMIUM_PATH is set: use exactly that binary.
 * 2. CI, or the matching browser is installed: Playwright's own browser.
 * 3. Otherwise (a machine with a pre-installed browser of another revision and no way to run
 *    "playwright install"): the newest headless shell found in PLAYWRIGHT_BROWSERS_PATH.
 */
export function resolveChromiumExecutable(): string | undefined {
  const explicit = process.env["E2E_CHROMIUM_PATH"];
  if (explicit) return explicit;
  if (process.env["CI"]) return undefined;
  if (existsSync(chromium.executablePath())) return undefined;
  const fallback = findPreinstalledHeadlessShell();
  // The config is loaded once per worker as well; report the substitution only once.
  if (fallback && process.env["TEST_WORKER_INDEX"] === undefined) {
    console.warn(
      `[e2e] No Chromium for this Playwright version at ${chromium.executablePath()}; using ${fallback}`,
    );
  }
  return fallback;
}

const FULL_DIR = /^chromium-(\d+)$/;

/**
 * The full Chromium for a test that loads a browser extension (F7): the headless shell has no
 * extensions. `undefined` means Playwright's own Chromium of the channel "chromium" (CI, or the
 * matching browser is installed); otherwise E2E_CHROMIUM_FULL_PATH or the newest full Chromium
 * in PLAYWRIGHT_BROWSERS_PATH.
 */
export function resolveFullChromiumExecutable(): string | undefined {
  const explicit = process.env["E2E_CHROMIUM_FULL_PATH"];
  if (explicit) return explicit;
  if (process.env["CI"]) return undefined;
  if (existsSync(chromium.executablePath())) return undefined;
  const browsersPath = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (!browsersPath || browsersPath === "0" || !existsSync(browsersPath)) return undefined;
  const revisions = readdirSync(browsersPath)
    .map((name) => ({ name, revision: Number(FULL_DIR.exec(name)?.[1] ?? Number.NaN) }))
    .filter((entry) => !Number.isNaN(entry.revision))
    .sort((a, b) => b.revision - a.revision);
  for (const { name } of revisions) {
    const executable = join(browsersPath, name, "chrome-linux64", "chrome");
    if (existsSync(executable)) return executable;
  }
  return undefined;
}
