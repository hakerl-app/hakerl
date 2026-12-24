import type { Browser } from "@playwright/test";

import { ADMIN, CSRF, expect } from "./fixtures.js";

/**
 * A new account of its own, signed in in a browser context of its own. For flows that go
 * through everything of a user (B11, B12): nothing of another test lies in its inbox or in
 * its "Mein Tag".
 */
export async function freshAccount(browser: Browser, baseURL: string) {
  const options = { baseURL, extraHTTPHeaders: CSRF };
  const admin = await browser.newContext(options);
  expect((await admin.request.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const email = `eigen-${String(Date.now())}-${String(Math.random()).slice(2, 8)}@hakerl.example`;
  const created = await admin.request.post("/api/users", { data: { email, name: "Ida Ordnung" } });
  expect(created.status()).toBe(201);
  const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
  await admin.close();

  const context = await browser.newContext(options);
  const api = context.request;
  expect(
    (await api.post("/api/auth/login", { data: { email, password: temporaryPassword } })).status(),
  ).toBe(200);
  await api.post("/api/auth/password", {
    data: { currentPassword: temporaryPassword, newPassword: "e2e-eigenes-passwort" },
  });
  const inbox = (await (await api.get("/api/inbox")).json()) as { id: string };
  return { context, api, inboxId: inbox.id, page: await context.newPage() };
}
