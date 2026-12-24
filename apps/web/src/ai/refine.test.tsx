import {
  AI_REFINE_PREVIOUS_MAX,
  type AiRefine,
  type AiShred,
  type AiStatus,
  type AiTaskDrafts,
  type ProjectDetails,
  type TaskDetails,
} from "@hakerl/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { RefineBar } from "./refine-bar";

// "Nachschärfen" (K9) at the suggestions of the AI. That the wish reaches the model as data,
// with the same gate as the call itself, is tested in apps/api/test/ai-refine.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const anna = { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials };
const project: ProjectDetails = {
  id: ID(5),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "Der alte Router fällt oft aus.",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};
const STEPS: AiShred = {
  schritte: [
    { titel: "Seriennummer notieren", minuten: 5 },
    { titel: "Router tauschen", minuten: 45 },
    { titel: "Verbindung prüfen", minuten: 10 },
  ],
};
const SHORTER: AiShred = { schritte: [{ titel: "Router tauschen", minuten: 45 }] };
const DRAFTS: AiTaskDrafts = {
  aufgaben: [
    { titel: "Angebot schicken", beschreibung: "", kunde: null, faellig: null, prioritaet: "NONE" },
  ],
};
const status: AiStatus = {
  available: true,
  blockedBy: null,
  remainingToday: 30,
  images: true,
  voice: false,
  webSearch: false,
};
const streamed = (result: object) =>
  [
    { type: "delta", text: JSON.stringify(result).slice(0, 20) },
    { type: "result", result, remainingToday: 29 },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");

/** The first call gets the steps; every one after it the shorter steps. */
function aiApi() {
  let shreds = 0;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "POST" && call.path === `/ai/tasks/${ID(7)}/shred`) {
        shreds += 1;
        return { text: streamed(shreds === 1 ? STEPS : SHORTER) };
      }
      if (call.method === "POST" && call.path.startsWith("/ai/tasks-from-")) {
        return { text: streamed(DRAFTS) };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === `/tasks/${ID(7)}`) return { body: task };
      if (call.path === "/projects") return { body: [project] };
      if (call.path === `/projects/${ID(5)}`) return { body: project };
      if (call.path === `/projects/${ID(5)}/people`) return { body: [] };
      if (call.path.startsWith("/ai/status")) return { body: status };
      return undefined;
    },
  });
}

const aiCalls = (calls: MockCall[], path: string) =>
  calls.filter((call) => call.method === "POST" && call.path === path);

describe("Nachschärfen (K9)", () => {
  it("asks the same function again with a wish and the suggestion, and takes nothing over", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await screen.findByRole("region", { name: "KI" });
    await user.click(within(area).getByRole("button", { name: "KI" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Schreddern/ }));
    const view = await within(area).findByRole("region", { name: "Schreddern" });
    await within(view).findByRole("button", { name: "3 Schritte übernehmen" });

    // Closed at first; the field and the quick wishes behind "Nachschärfen".
    const refine = within(view).getByRole("button", { name: "Nachschärfen" });
    expect(refine).toHaveAttribute("aria-expanded", "false");
    expect(within(view).queryByRole("textbox", { name: "Was soll anders werden?" })).toBeNull();
    await user.click(refine);
    expect(refine).toHaveAttribute("aria-expanded", "true");
    const group = within(view).getByRole("group", { name: "Nachschärfen" });
    expect(within(group).getByRole("textbox", { name: "Was soll anders werden?" })).toHaveAttribute(
      "maxlength",
      "300",
    );
    await user.click(within(group).getByRole("button", { name: "Kürzer" }));
    expect(aiCalls(calls, `/ai/tasks/${ID(7)}/shred`).at(-1)?.body).toEqual({
      refine: { wish: "Kürzer", previous: STEPS },
    });
    // The new steps take the place of the old ones.
    await within(view).findByRole("button", { name: "1 Schritt übernehmen" });
    expect(view).toHaveFocus();

    // A wish of one's own: Enter sends it, and not "Übernehmen" of the form around it.
    await user.click(within(view).getByRole("button", { name: "Nachschärfen" }));
    await user.type(
      within(view).getByRole("textbox", { name: "Was soll anders werden?" }),
      "  Mit Prüfung am Ende {Enter}",
    );
    expect(aiCalls(calls, `/ai/tasks/${ID(7)}/shred`).at(-1)?.body).toEqual({
      refine: { wish: "Mit Prüfung am Ende", previous: SHORTER },
    });
    await within(view).findByRole("button", { name: "1 Schritt übernehmen" });

    // "Neu erzeugen": the same call as at first, without a wish.
    await user.click(within(view).getByRole("button", { name: "Neu erzeugen" }));
    const shreds = aiCalls(calls, `/ai/tasks/${ID(7)}/shred`);
    expect(shreds).toHaveLength(4);
    expect(shreds.at(-1)?.body).toBeUndefined();
    await within(view).findByRole("button", { name: "1 Schritt übernehmen" });
    expect(calls.some((call) => call.path.endsWith("/apply"))).toBe(false);
  });

  it("asks from the same text once more, and not for a picture", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/inbox");
    await user.click(await screen.findByRole("button", { name: "Aus Text oder Bild" }));
    const dialog = await screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
    await user.type(within(dialog).getByRole("textbox", { name: "Text" }), "Angebot an Zeller.");
    await user.click(within(dialog).getByRole("button", { name: "Aufgaben erkennen" }));
    await within(dialog).findByText(/1 Aufgabe gefunden/);
    await user.click(within(dialog).getByRole("button", { name: "Nachschärfen" }));
    await user.click(within(dialog).getByRole("button", { name: "Ausführlicher" }));
    expect(aiCalls(calls, "/ai/tasks-from-text").at(-1)?.body).toEqual({
      text: "Angebot an Zeller.",
      projectId: null,
      refine: { wish: "Ausführlicher", previous: DRAFTS },
    });
    await within(dialog).findByText(/1 Aufgabe gefunden/);
    await within(dialog).findByRole("button", { name: "1 Aufgabe anlegen" });
    expect(dialog).toHaveFocus();

    // A picture is sent once: its tasks have neither "Nachschärfen" nor "Neu erzeugen".
    await user.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    await user.upload(
      within(dialog).getByLabelText("Bild wählen", { selector: "input" }),
      new File(
        [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])],
        "tafel.png",
        {
          type: "image/png",
        },
      ),
    );
    await within(dialog).findByText("tafel.png");
    await user.click(within(dialog).getByRole("button", { name: "Aufgaben erkennen" }));
    await within(dialog).findByRole("button", { name: "1 Aufgabe anlegen" });
    expect(within(dialog).queryByRole("button", { name: "Nachschärfen" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Neu erzeugen" })).toBeNull();
  });
});

describe("the bar of Nachschärfen", () => {
  it("offers only „Neu erzeugen“ for a suggestion too long to send back", async () => {
    const user = userEvent.setup();
    const onRefine = vi.fn<(refine: AiRefine | null) => void>();
    const long = { text: "x".repeat(AI_REFINE_PREVIOUS_MAX) };
    render(<RefineBar previous={long} onRefine={onRefine} />);
    expect(screen.queryByRole("button", { name: "Nachschärfen" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Neu erzeugen" }));
    expect(onRefine).toHaveBeenCalledWith(null);
  });

  it("sends no empty wish", async () => {
    const user = userEvent.setup();
    const onRefine = vi.fn<(refine: AiRefine | null) => void>();
    render(<RefineBar previous={STEPS} onRefine={onRefine} />);
    await user.click(screen.getByRole("button", { name: "Nachschärfen" }));
    const send = screen.getByRole("button", { name: "Wunsch senden" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    await user.click(send);
    await user.type(screen.getByRole("textbox", { name: "Was soll anders werden?" }), "   {Enter}");
    expect(onRefine).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Was soll anders werden?" })).toHaveValue("   ");
    });
  });
});
