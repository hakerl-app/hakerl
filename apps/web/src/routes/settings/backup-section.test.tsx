import type { BackupInfo, SystemInfo } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const system: SystemInfo = {
  version: "1.12.0",
  publicUrl: null,
  mail: null,
  push: { enabled: false, publicKey: null, subject: null, devices: 0 },
  secretConfigured: true,
};

async function show(backup: BackupInfo) {
  mockApi({
    me: { ...TEST_USER, role: "ADMIN" },
    handler: ({ path }) => {
      if (path === "/system") return { body: system };
      if (path === "/system/backup") return { body: backup };
      return undefined;
    },
  });
  renderApp("/settings/system");
  return within(await screen.findByRole("region", { name: "Sicherung" }, { timeout: 5000 }));
}

const GOOD = "2026-12-23T02:15:09Z";

describe("Sicherung (I11)", () => {
  it("shows the last good backup and its size", async () => {
    const part = await show({ state: "OK", ranAt: GOOD, goodAt: GOOD, goodBytes: 5_242_880 });
    expect(part.getByText(/Letzte gute Sicherung: 23\.12\.2026.*5\s?MB/)).toBeVisible();
    expect(part.getByText("In Ordnung")).toBeVisible();
    expect(part.queryByRole("button")).toBeNull();
  });

  it("shows the command that sets it up while no backup was ever seen", async () => {
    const part = await show({ state: "NEVER", ranAt: null, goodAt: null, goodBytes: null });
    expect(part.getByText(/systemctl enable --now hakerl-backup\.timer/)).toBeVisible();
    expect(part.getByRole("button", { name: /Kopieren/ })).toBeVisible();
  });

  it("says that the last run failed and where the reason is", async () => {
    const part = await show({
      state: "FAILED",
      ranAt: "2026-12-24T02:15:09Z",
      goodAt: null,
      goodBytes: null,
    });
    expect(part.getByText("Fehlgeschlagen")).toBeVisible();
    expect(part.getByText("Es gibt noch keine gute Sicherung.", { exact: false })).toBeVisible();
    expect(part.getByText(/journalctl -u hakerl-backup/)).toBeVisible();
  });

  it("says that the last good backup is too old", async () => {
    const part = await show({ state: "OLD", ranAt: GOOD, goodAt: GOOD, goodBytes: null });
    expect(part.getByText("Zu alt")).toBeVisible();
    expect(part.getByText(/list-timers hakerl-backup\.timer/)).toBeVisible();
  });
});
