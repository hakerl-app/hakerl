import { join } from "node:path";

import { type APIRequestContext, expect, test as base } from "@playwright/test";

/** Seeded by `pnpm seed` (apps/api/src/seed.ts). */
export const SEED_PASSWORD = process.env["E2E_SEED_PASSWORD"] ?? "hakerl-beispiel-2026";
export const ADMIN = {
  email: "anna.kern@hakerl.example",
  password: SEED_PASSWORD,
  name: "Anna Kern",
};
export const MEMBER = {
  email: "max.steiner@hakerl.example",
  password: SEED_PASSWORD,
  name: "Max Steiner",
};

/** The header every state-changing request needs (CSRF protection of the API). */
export const CSRF = { "x-hakerl-request": "1" };

/**
 * Whether the API under test answers AI calls with its stand-in (AI_STUB=1), as the API that
 * Playwright starts itself does. A running system given by E2E_BASE_URL is a production
 * build: it refuses the stand-in and would call the real AI. Tests never do that, so every
 * test that makes an AI call skips itself there.
 */
export const AI_STAND_IN = !process.env["E2E_BASE_URL"];
/** The reason shown for such a skipped test. */
export const NO_STAND_IN = "makes AI calls: needs the stand-in, which a running system has not";

export type Mode = "system" | "light" | "dark";

export interface Account {
  email: string;
  password: string;
  name: string;
  /** Path of a storage-state file with this account's session cookie. */
  storageState: string;
  /** API client signed in as this account. */
  api: APIRequestContext;
}

interface WorkerFixtures {
  /** A fresh member account for this worker, so parallel tests never share settings. */
  account: Account;
}

interface TestFixtures {
  /** Stores an appearance in the account, as if the user had chosen it earlier. */
  setTheme: (theme: {
    template?: string;
    mode?: Mode;
    background?: string;
    blur?: string;
  }) => Promise<void>;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  account: [
    async ({ playwright }, use, workerInfo) => {
      const baseURL = workerInfo.project.use.baseURL;
      const options = { ...(baseURL ? { baseURL } : {}), extraHTTPHeaders: CSRF };

      // The admin creates the account; it gets a temporary password.
      const admin = await playwright.request.newContext(options);
      expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
      const email = `e2e-${workerInfo.project.name}-${workerInfo.workerIndex}-${Date.now()}@hakerl.example`;
      const created = await admin.post("/api/users", { data: { email, name: "Erika Test" } });
      expect(created.status()).toBe(201);
      const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
      await admin.dispose();

      // The user signs in and replaces the temporary password.
      const api = await playwright.request.newContext(options);
      const password = "e2e-eigenes-passwort";
      expect(
        (
          await api.post("/api/auth/login", { data: { email, password: temporaryPassword } })
        ).status(),
      ).toBe(200);
      expect(
        (
          await api.post("/api/auth/password", {
            data: { currentPassword: temporaryPassword, newPassword: password },
          })
        ).status(),
      ).toBe(200);

      const storageState = join(
        workerInfo.project.outputDir,
        `account-${workerInfo.workerIndex}.json`,
      );
      await api.storageState({ path: storageState });
      await use({ email, password, name: "Erika Test", storageState, api });
      await api.dispose();
    },
    { scope: "worker" },
  ],

  // Every test starts signed in as the worker's account unless it overrides storageState.
  storageState: async ({ account }, use) => {
    await use(account.storageState);
  },

  setTheme: async ({ account }, use) => {
    const save = async (theme: {
      template?: string;
      mode?: Mode;
      background?: string;
      blur?: string;
    }) => {
      const response = await account.api.patch("/api/profile", {
        data: {
          theme: {
            template: "stahlblau",
            mode: "system",
            background: "waves",
            blur: "soft",
            ...theme,
          },
        },
      });
      expect(response.status()).toBe(200);
    };
    await use(save);
    await save({});
  },
});

export { expect };
