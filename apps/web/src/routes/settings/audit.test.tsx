import type { AdminUser, AuditEntry, AuditPage, SignInEntry } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// The audit log in the interface (I5): Einstellungen → Protokoll for admins, and the own
// sign-ins under Sicherheit. What is written and who reads it: apps/api/test/audit*.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const anna = { id: TEST_USER.id, name: "Anna Kern" };
const max = { id: ID(2), name: "Max Steiner" };
const people: AdminUser[] = [
  {
    id: anna.id,
    email: "anna@example.com",
    name: anna.name,
    initials: "AK",
    role: "ADMIN",
    disabled: false,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor: false,
    microsoft: false,
    createdAt: "2026-11-01T08:00:00.000Z",
  },
  {
    id: max.id,
    email: "max@example.com",
    name: max.name,
    initials: "MS",
    role: "MEMBER",
    disabled: false,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor: false,
    microsoft: false,
    createdAt: "2026-11-01T08:00:00.000Z",
  },
];

const entry = (n: number, extra: Partial<AuditEntry>): AuditEntry => ({
  id: ID(n),
  at: "2026-11-30T09:00:00.000Z",
  kind: "LOGIN_SUCCEEDED",
  actor: null,
  target: null,
  project: null,
  ip: null,
  userAgent: null,
  details: {},
  ...extra,
});

function auditApi(pages: Record<string, AuditPage>) {
  return mockApi({
    me: ADMIN,
    handler: (call: MockCall) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/users") return { body: people };
      if (call.path.startsWith("/audit")) {
        const query = call.path.slice("/audit".length);
        return { body: pages[query] ?? { entries: [], next: null } };
      }
      return undefined;
    },
  });
}

describe("Einstellungen → Protokoll (I5)", () => {
  it("lists what happened, by whom, about whom, where and when, newest first", async () => {
    auditApi({
      "": {
        entries: [
          entry(1, {
            kind: "USER_BLOCKED",
            actor: anna,
            target: max,
            ip: "10.1.2.3",
            userAgent: "Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/150.0",
          }),
          entry(2, { kind: "LOGIN_FAILED", target: max, details: { reason: "PASSWORD" } }),
          entry(3, { kind: "LOGIN_FAILED", details: { reason: "UNKNOWN_ADDRESS" } }),
          entry(4, {
            kind: "PROJECT_SHARES",
            actor: null,
            target: null,
            project: { id: ID(9), name: null },
          }),
          entry(5, { kind: "PROJECT_OWNER", actor: anna, project: { id: ID(8), name: "Intern" } }),
        ],
        next: null,
      },
    });
    renderApp("/settings/audit");
    expect(await screen.findByRole("heading", { level: 2, name: "Protokoll" })).toBeVisible();
    const list = within(await screen.findByRole("list", { name: "Protokoll" }));
    const rows = list.getAllByRole("listitem").map((item) => item.textContent);
    expect(rows[0]).toContain("Konto gesperrt");
    expect(rows[0]).toContain("durch Anna Kern · betrifft Max Steiner");
    expect(rows[0]).toContain("Adresse: 10.1.2.3 · Firefox, Windows");
    expect(rows[1]).toContain("Anmeldung fehlgeschlagen: falsches Passwort");
    expect(rows[1]).toContain("betrifft Max Steiner");
    expect(rows[1]).not.toContain("durch");
    expect(rows[2]).toContain("Anmeldung fehlgeschlagen: unbekannte Adresse");
    expect(rows[2]).toContain("durch das System");
    expect(rows[3]).toContain("Privates Projekt");
    expect(rows[4]).toContain("Projekt „Intern“");
  });

  it("narrows by kind and by person, and loads more", async () => {
    const user = userEvent.setup();
    const { calls } = auditApi({
      "": { entries: [entry(1, { kind: "LOGOUT", actor: anna })], next: ID(1) },
      [`?before=${ID(1)}`]: {
        entries: [entry(2, { kind: "PASSWORD_CHANGED", actor: anna })],
        next: null,
      },
      "?kind=USER_BLOCKED": { entries: [entry(3, { kind: "USER_BLOCKED" })], next: null },
      [`?kind=USER_BLOCKED&userId=${max.id}`]: { entries: [], next: null },
    });
    renderApp("/settings/audit");
    const list = within(await screen.findByRole("list", { name: "Protokoll" }));
    await user.click(screen.getByRole("button", { name: "Mehr laden" }));
    await waitFor(() => {
      expect(list.getAllByRole("listitem")).toHaveLength(2);
    });
    expect(screen.queryByRole("button", { name: "Mehr laden" })).not.toBeInTheDocument();

    await choose(user, screen.getByRole("combobox", { name: "Art" }), "Konto gesperrt");
    await waitFor(() => {
      expect(calls.some((call) => call.path === "/audit?kind=USER_BLOCKED")).toBe(true);
    });
    await choose(user, screen.getByRole("combobox", { name: "Person" }), "Max Steiner");
    expect(await screen.findByText("Keine Einträge.")).toBeVisible();
    expect(calls.map((call) => call.path)).toContain(`/audit?kind=USER_BLOCKED&userId=${max.id}`);
  });
});

describe("the own sign-ins under Sicherheit (I5)", () => {
  it("shows sign-ins, failed attempts and a lock, with device and address", async () => {
    const signIns: SignInEntry[] = [
      {
        id: ID(1),
        at: "2026-11-30T09:00:00.000Z",
        kind: "ACCOUNT_LOCKED",
        reason: null,
        method: "PASSWORD",
        ip: "10.9.9.9",
        userAgent: null,
      },
      {
        id: ID(2),
        at: "2026-11-30T08:59:00.000Z",
        kind: "LOGIN_FAILED",
        reason: "PASSWORD",
        method: "PASSWORD",
        ip: "10.9.9.9",
        userAgent: null,
      },
      {
        id: ID(3),
        at: "2026-11-30T08:00:00.000Z",
        kind: "LOGIN_SUCCEEDED",
        reason: null,
        method: "PASSWORD",
        ip: "10.1.2.3",
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Version/19.0 Mobile Safari/604.1",
      },
    ];
    mockApi({
      handler: (call) =>
        call.method === "GET" && call.path === "/auth/sign-ins" ? { body: signIns } : undefined,
    });
    renderApp("/settings/security");
    const list = within(await screen.findByRole("list", { name: "Letzte Anmeldungen" }));
    expect(list.getAllByRole("listitem").map((item) => item.firstChild?.textContent)).toEqual([
      "Gesperrt nach Fehlversuchen",
      "Fehlversuch: falsches Passwort",
      "Angemeldet",
    ]);
    expect(list.getAllByRole("listitem")[2]).toHaveTextContent("Safari, iOS · Adresse: 10.1.2.3");
  });
});
