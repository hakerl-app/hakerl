import type { AiStatus, CurrentUser } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

// Phase 8c, step 1: "Effekte" in "Darstellung" (J6) and the page "Arbeitsweise" (B13, K17).

const off: AiStatus = {
  available: false,
  blockedBy: "OFF",
  remainingToday: 0,
  images: false,
  voice: false,
  webSearch: false,
};

/** A server that keeps what the profile was changed to. */
function profileApi(options: { status?: AiStatus } = {}) {
  let me: CurrentUser = TEST_USER;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH" && call.path === "/profile") {
        me = { ...me, ...(call.body as Partial<CurrentUser>) };
        return { body: me };
      }
      if (call.method === "GET" && call.path === "/ai/status") {
        return { body: options.status ?? off };
      }
      return undefined;
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the effects in „Darstellung“ (J6)", () => {
  it("switches motion and sounds at once, for the account", async () => {
    const user = userEvent.setup();
    const { calls } = profileApi();
    renderApp("/settings/appearance");
    const effects = within(await screen.findByRole("group", { name: "Effekte" }));
    const motion = effects.getByRole("switch", { name: "Bewegung und Effekte" });
    const sounds = effects.getByRole("switch", { name: "Töne" });
    expect(motion).toBeChecked();
    expect(sounds).toBeChecked();
    expect(motion).toHaveAccessibleDescription(
      "Neigen beim Ziehen, Konfetti beim Erledigen, Serie",
    );
    await user.click(motion);
    await user.click(sounds);
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        { effectsEnabled: false },
        { soundsEnabled: false },
      ]);
    });
    expect(motion).not.toBeChecked();
    expect(sounds).not.toBeChecked();
  });

  it("says so when the device asks for less motion: the effects stay off", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("reduced-motion"),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    );
    profileApi();
    renderApp("/settings/appearance");
    const motion = await screen.findByRole("switch", { name: "Bewegung und Effekte" });
    expect(motion).not.toBeChecked();
    expect(motion).toBeDisabled();
    expect(motion).toHaveAccessibleDescription(
      "Dein Gerät meldet „Bewegung reduzieren“. Die Effekte bleiben aus.",
    );
    // Sounds are no motion: they stay the user's choice.
    expect(screen.getByRole("switch", { name: "Töne" })).toBeEnabled();
  });
});

describe("the page „Arbeitsweise“ (B13, K17)", () => {
  it("switches the after-hours hint at once; without the AI there is no voice to choose", async () => {
    const user = userEvent.setup();
    const { calls } = profileApi();
    renderApp("/settings/work");
    expect(await screen.findByRole("heading", { name: "Arbeitsweise" })).toBeInTheDocument();
    const guard = screen.getByRole("switch", { name: "Feierabend-Hinweis" });
    expect(guard).not.toBeChecked();
    await user.click(guard);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: "/profile",
        body: { afterHoursGuard: true },
      });
    });
    expect(guard).toBeChecked();
    expect(screen.queryByRole("combobox", { name: "Tonfall der KI" })).not.toBeInTheDocument();
  });

  it("switches the keys of one letter off and on (W5, WCAG 2.1.4)", async () => {
    const user = userEvent.setup();
    const { calls } = profileApi();
    renderApp("/settings/work");
    const keys = await screen.findByRole("switch", { name: "Kürzel mit einer Taste" });
    expect(keys).toBeChecked();
    expect(keys).toHaveAccessibleDescription(/„N“ öffnet „Neue Aufgabe“, „\/“ die Suche/);
    await user.click(keys);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: "/profile",
        body: { singleKeyShortcuts: false },
      });
    });
    expect(keys).not.toBeChecked();
  });

  it("offers the four voices of the AI while it is switched on", async () => {
    const user = userEvent.setup();
    const { calls } = profileApi({
      status: { ...off, available: true, blockedBy: null, remainingToday: 30 },
    });
    renderApp("/settings/work");
    const tone = await screen.findByRole("combobox", { name: "Tonfall der KI" });
    expect(tone).toHaveTextContent("Sachlich und professionell");
    expect(await offered(user, tone)).toEqual([
      "Sachlich und professionell",
      "Strenger Feldwebel",
      "Zynischer Tech-Lead",
      "Zen-Meister",
    ]);
    await user.keyboard("{Escape}");
    await choose(user, tone, "Zen-Meister");
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "PATCH", path: "/profile", body: { aiTone: "ZEN" } });
    });
  });
});
