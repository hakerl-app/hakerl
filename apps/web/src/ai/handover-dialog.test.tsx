import type { AiHandover, AiHandoverContext, AiStatus, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// K16 "Übergabe" in the menu of the user: to whom, the report to edit by project, the group
// of tasks the deputy may not see, "Kopieren" and "Übergeben". The rules at the server are
// tested in apps/api/test/ai-handover.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const anna = { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials };
const dora = { id: ID(9), name: "Dora Vogel", initials: "DV" };
const row = (id: string, title: string, projectName: string): ViewTask => ({
  id,
  projectId: ID(5),
  columnId: ID(6),
  title,
  done: false,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [anna],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  projectName,
  role: "OWNER",
});
const router = row(ID(1), "Router tauschen", "Kunden-Onboarding");
const offer = row(ID(2), "Angebot schreiben", "Kunden-Onboarding");
const contract = row(ID(3), "Vertrag lesen", "Verträge");
const salary = row(ID(4), "Gehaltsliste prüfen", "Personal");
const CONTEXT: AiHandoverContext = {
  deputy: dora,
  tasks: [router, offer],
  titleOnly: [contract],
  noAccess: [salary],
};
const REPORT: AiHandover = {
  deputy: dora,
  summary: "Zwei Aufgaben stehen an.",
  entries: [
    { task: router, state: "Gerät bestellt.", nextStep: "Termin abstimmen." },
    { task: offer, state: "Noch offen.", nextStep: "Angebot anfragen." },
  ],
  titleOnly: [{ task: contract, state: "", nextStep: "" }],
};
const on: AiStatus = {
  available: true,
  blockedBy: null,
  remainingToday: 30,
  images: false,
  voice: false,
  webSearch: false,
};
const streamed = [
  { type: "context", context: CONTEXT },
  { type: "delta", text: '{"zusammenfassung":"Zwei' },
  { type: "result", result: REPORT, remainingToday: 29 },
]
  .map((event) => `${JSON.stringify(event)}\n`)
  .join("");

function handoverApi(ai: AiStatus = on) {
  return mockApi({
    handler: (call) => {
      if (call.method === "POST" && call.path === "/ai/handover") return { text: streamed };
      if (call.method === "POST" && call.path === "/ai/handover/apply") {
        const { tasks } = call.body as { tasks: unknown[] };
        return { body: { deputy: dora, count: tasks.length } };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === "/ai/handover/people") return { body: [dora] };
      if (call.path.startsWith("/ai/status")) return { body: ai };
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;
const open = async (user: User) => {
  const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
  await user.click(await within(nav).findByRole("button", { name: "Menü von Anna Kern" }));
  await user.click(await screen.findByRole("menuitem", { name: "Übergabe" }));
  return screen.findByRole("dialog", { name: "Übergabe" });
};
const ask = async (user: User, dialog: HTMLElement) => {
  await user.click(within(dialog).getByRole("combobox", { name: "An wen" }));
  await user.click(await screen.findByRole("option", { name: "Dora Vogel" }));
  await user.click(within(dialog).getByRole("button", { name: "Bericht erstellen" }));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Übergabe (K16)", () => {
  it("is not in the menu of the user while the AI is off; with it the menu has four entries", async () => {
    const user = userEvent.setup();
    handoverApi({ ...on, available: false, blockedBy: "OFF" });
    const { unmount } = renderApp("/my-day");
    let nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await user.click(within(nav).getByRole("button", { name: "Menü von Anna Kern" }));
    let menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    expect(within(menu).queryByRole("menuitem", { name: "Übergabe" })).toBeNull();
    unmount();

    handoverApi();
    renderApp("/my-day");
    nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await user.click(await within(nav).findByRole("button", { name: "Menü von Anna Kern" }));
    menu = await screen.findByRole("menu");
    await waitFor(() => {
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Profil", "Einstellungen", "Übergabe", "Abmelden"]);
    });
  });

  it("asks to whom and sends nothing before „Bericht erstellen“", async () => {
    const user = userEvent.setup();
    const { calls } = handoverApi();
    renderApp("/my-day");
    const dialog = await open(user);
    const start = within(dialog).getByRole("button", { name: "Bericht erstellen" });
    expect(start).toBeDisabled();
    expect(start).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    await ask(user, dialog);
    expect(calls).toContainEqual({
      method: "POST",
      path: "/ai/handover",
      body: { deputyId: dora.id, from: null, until: null },
    });
  });

  it("shows the report by project, with the tasks the deputy may not see apart", async () => {
    const user = userEvent.setup();
    const { calls } = handoverApi();
    renderApp("/my-day");
    const dialog = await open(user);
    await ask(user, dialog);
    expect(await within(dialog).findByRole("textbox", { name: "Zusammenfassung" })).toHaveValue(
      "Zwei Aufgaben stehen an.",
    );
    const onboarding = within(dialog).getByRole("region", { name: "Kunden-Onboarding" });
    expect(within(onboarding).getByRole("textbox", { name: "Stand: Router tauschen" })).toHaveValue(
      "Gerät bestellt.",
    );
    const contracts = within(dialog).getByRole("region", { name: "Verträge" });
    expect(
      within(contracts).getByText(
        "Die KI ist in diesem Projekt aus. Schreib Stand und nächsten Schritt selbst.",
      ),
    ).toBeVisible();
    const apart = within(dialog).getByRole("region", { name: "Kein Zugriff für Dora Vogel" });
    expect(within(apart).getByText("Gehaltsliste prüfen")).toBeVisible();
    expect(within(apart).queryByRole("checkbox")).toBeNull();
    expect(calls.some((call) => call.path === "/ai/handover/apply")).toBe(false);

    // Edited, one left out, handed over.
    await user.click(
      within(onboarding).getByRole("checkbox", { name: "Übergeben: Angebot schreiben" }),
    );
    await user.type(
      within(contracts).getByRole("textbox", { name: "Nächster Schritt: Vertrag lesen" }),
      "Bis Freitag lesen.",
    );
    expect(
      within(dialog).getByText(
        "2 Aufgaben bekommen je einen Kommentar mit Stand und nächstem Schritt, und Dora Vogel wird zuständig.",
      ),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Übergeben" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/ai/handover/apply",
      body: {
        deputyId: dora.id,
        tasks: [
          { taskId: router.id, state: "Gerät bestellt.", nextStep: "Termin abstimmen." },
          { taskId: contract.id, state: "", nextStep: "Bis Freitag lesen." },
        ],
      },
    });
    expect(await within(dialog).findByText("2 Aufgaben an Dora Vogel übergeben.")).toBeVisible();
  });

  it("copies the report as text, without what the deputy may not see", async () => {
    const user = userEvent.setup();
    const write = vi.fn(() => Promise.resolve());
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
      writeText: write,
    } as unknown as Clipboard);
    handoverApi();
    renderApp("/my-day");
    const dialog = await open(user);
    await ask(user, dialog);
    await user.click(await within(dialog).findByRole("button", { name: "Kopieren: Bericht" }));
    await waitFor(() => {
      expect(write).toHaveBeenCalledTimes(1);
    });
    const text = (write.mock.calls[0] as unknown as [string])[0];
    expect(text).toBe(
      [
        "Übergabe an Dora Vogel",
        "Zwei Aufgaben stehen an.",
        "Kunden-Onboarding\n- Router tauschen\n  Stand: Gerät bestellt.\n  Nächster Schritt: Termin abstimmen.\n- Angebot schreiben\n  Stand: Noch offen.\n  Nächster Schritt: Angebot anfragen.",
        "Verträge\n- Vertrag lesen",
      ].join("\n\n"),
    );
    expect(text).not.toContain("Gehaltsliste");
  });
});
