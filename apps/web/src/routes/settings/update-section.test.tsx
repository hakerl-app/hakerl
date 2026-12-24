import type { SystemInfo, UpdateInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Updates from the app (I10): the version that waits, what is new, the password, the steps.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const system: SystemInfo = {
  version: "1.11.0",
  publicUrl: null,
  mail: null,
  push: { enabled: false, publicKey: null, subject: null, devices: 0 },
  secretConfigured: true,
};
const idle: UpdateInfo = {
  configured: true,
  version: "1.11.0",
  available: null,
  changelog: "",
  checkedAt: "2026-12-24T05:40:00Z",
  state: "idle",
  step: null,
  error: null,
  from: null,
  to: null,
  finishedAt: null,
};
const waiting: UpdateInfo = {
  ...idle,
  available: "1.12.0",
  changelog:
    "## 1.12.0 – 2. Jänner 2027\n\nWas neu ist.\n\n### Neu\n\n- Offline mit `sw.js`\n- <b>kein</b> **HTML**",
};

function updateApi(
  start: UpdateInfo,
  extra: (
    call: MockCall,
    set: (next: UpdateInfo) => void,
  ) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  let info = start;
  return mockApi({
    me: ADMIN,
    handler: (call) => {
      const custom = extra(call, (next) => {
        info = next;
      });
      if (custom) return custom;
      if (call.path === "/system") return { body: system };
      if (call.path === "/system/update" && call.method === "GET") return { body: info };
      return undefined;
    },
  });
}
const section = async () =>
  within(await screen.findByRole("region", { name: "Version" }, { timeout: 5000 }));

describe("Version und Updates (I10)", () => {
  it("shows the one command while the service is not set up", async () => {
    updateApi({ ...idle, configured: false, checkedAt: null });
    renderApp("/settings/system");
    const part = await section();
    expect(await part.findByText("cd /opt/hakerl && ./scripts/setup-updater.sh")).toBeVisible();
    expect(part.queryByRole("button", { name: "Nach Updates suchen" })).toBeNull();
  });

  it("looks for a new version on request", async () => {
    updateApi(idle, (call, set) => {
      if (call.path !== "/system/update/check") return undefined;
      set(waiting);
      return { body: { ...idle, state: "checking" } };
    });
    renderApp("/settings/system");
    const part = await section();
    expect(await part.findByText(/^Aktuell\. Zuletzt geprüft/)).toBeVisible();
    await userEvent.click(part.getByRole("button", { name: "Nach Updates suchen" }));
    expect(await part.findByRole("button", { name: "Suche läuft …" })).toBeDisabled();
    expect(await part.findByText("1.12.0 ist da", {}, { timeout: 5000 })).toBeVisible();
  });

  it("shows what is new as text, and marks the page in the list", async () => {
    updateApi(waiting);
    renderApp("/settings/system");
    const part = await section();
    const notes = within(await part.findByRole("region", { name: "Das ist neu" }));
    expect(notes.getByRole("heading", { name: "1.12.0 – 2. Jänner 2027" })).toBeVisible();
    expect(notes.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Offline mit sw.js",
      "<b>kein</b> HTML",
    ]);
    expect(screen.getByRole("link", { name: /^System\s*Update$/ })).toBeVisible();
  });

  it("asks for the password, starts, and shows the steps", async () => {
    const user = userEvent.setup();
    updateApi(waiting, (call, set) => {
      if (call.path !== "/system/update" || call.method !== "POST") return undefined;
      if ((call.body as { password: string }).password !== "richtig-richtig") {
        return { status: 400, body: { statusCode: 400, code: "WRONG_PASSWORD", message: "" } };
      }
      set({ ...idle, state: "running", step: "backup", from: "1.11.0", to: "1.12.0" });
      return { body: { ...waiting, state: "requested" } };
    });
    renderApp("/settings/system");
    const part = await section();
    const open = await part.findByRole("button", { name: "Auf 1.12.0 aktualisieren" });
    await user.click(open);
    expect(part.getByLabelText("Aktuelles Passwort")).toHaveFocus();
    await user.click(part.getByRole("button", { name: "Abbrechen" }));
    const again = part.getByRole("button", { name: "Auf 1.12.0 aktualisieren" });
    expect(again).toHaveFocus();
    await user.click(again);
    await user.type(part.getByLabelText("Aktuelles Passwort"), "falsch{Enter}");
    expect(await part.findByText("Das aktuelle Passwort ist falsch.")).toBeVisible();
    await user.clear(part.getByLabelText("Aktuelles Passwort"));
    await user.type(part.getByLabelText("Aktuelles Passwort"), "richtig-richtig{Enter}");
    expect(await part.findByText("Update läuft: Prüfen")).toBeVisible();
    expect(part.queryByLabelText("Aktuelles Passwort")).toBeNull();
    expect(
      await part.findByText("Update läuft: Daten sichern", {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(part.getByText("Daten sichern").closest("li")).toHaveAttribute("aria-current", "step");
  });

  it("keeps asking while the server is away, then offers the new page", async () => {
    let gets = 0;
    updateApi({ ...idle, state: "running", step: "switch", to: "1.12.0" }, (call) => {
      if (call.path !== "/system/update") return undefined;
      gets += 1;
      if (gets === 2) return { status: 502, body: {} };
      if (gets > 2) {
        return {
          body: { ...idle, version: "1.12.0", state: "done", from: "1.11.0", to: "1.12.0" },
        };
      }
      return undefined;
    });
    renderApp("/settings/system");
    const part = await section();
    expect(
      await part.findByText(/^Hakerl startet gerade neu/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(
      await part.findByText("Das Update auf 1.12.0 ist fertig.", {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(part.getByRole("button", { name: "Seite neu laden" })).toBeVisible();
  }, 15_000);

  it("says in words what went wrong, and offers the update again", async () => {
    updateApi({ ...waiting, state: "failed", error: "ROLLED_BACK", from: "1.11.0", to: "1.12.0" });
    renderApp("/settings/system");
    const part = await section();
    await waitFor(() => {
      expect(part.getByRole("alert")).toHaveTextContent("Hakerl läuft wieder mit 1.11.0");
    });
    expect(part.getByRole("button", { name: "Auf 1.12.0 aktualisieren" })).toBeVisible();
  });
});
