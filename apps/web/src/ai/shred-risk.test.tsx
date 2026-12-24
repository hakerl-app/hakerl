import type { AiRisk, AiShred, AiStatus, ProjectDetails, TaskDetails } from "@hakerl/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { UserContext } from "@/auth/user-context";
import { sounds } from "@/effects/sound-engine";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { ScanLine } from "./scan-line";

// K11 "Schreddern" and K15 "Risiko-Check" in the view of a task, the minutes of a checklist
// item, and the scan line while the AI works. The rules at the server are tested in
// apps/api/test/ai-shred-risk.http.spec.ts.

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
  subtaskCount: 1,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [{ id: ID(8), title: "Ersatzgerät aussuchen", done: false, position: 0, minutes: 20 }],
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
const HINTS: AiRisk = {
  hinweise: [
    {
      titel: "Keine Sicherung",
      begruendung: "Die Konfiguration ginge verloren.",
      vorschlag: "Vorher sichern.",
    },
    {
      titel: "Termin offen",
      begruendung: "Das Büro wäre ohne Netz.",
      vorschlag: "Mit dem Kunden abstimmen.",
    },
  ],
};
const streamed = (result: object) => {
  const text = JSON.stringify(result);
  return [
    { type: "delta", text: text.slice(0, 20) },
    { type: "delta", text: text.slice(20) },
    { type: "result", result, remainingToday: 29 },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");
};
const status: AiStatus = {
  available: true,
  blockedBy: null,
  remainingToday: 30,
  images: false,
  voice: false,
  webSearch: false,
};

function shredApi(extra: (call: MockCall) => { body?: unknown } | undefined = () => undefined) {
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "POST" && call.path === `/ai/tasks/${ID(7)}/shred`) {
        return { text: streamed(STEPS) };
      }
      if (call.method === "POST" && call.path === `/ai/tasks/${ID(7)}/risk`) {
        return { text: streamed(HINTS) };
      }
      if (call.method === "POST" && call.path === `/ai/tasks/${ID(7)}/shred/apply`) {
        const { schritte } = call.body as { schritte: { titel: string; minuten: number | null }[] };
        return {
          body: {
            ...task,
            subtasks: [
              ...task.subtasks,
              ...schritte.map((step, index) => ({
                id: ID(9) + String(index),
                title: step.titel,
                done: false,
                position: index + 1,
                minutes: step.minuten,
              })),
            ],
          },
        };
      }
      if (call.method === "POST" && call.path === `/tasks/${ID(7)}/subtasks`) {
        return { status: 201, body: task };
      }
      if (call.method === "POST" && call.path === `/tasks/${ID(7)}/comments`) {
        return { status: 201, body: { id: ID(4), body: (call.body as { body: string }).body } };
      }
      if (call.method === "PATCH" && call.path === `/subtasks/${ID(8)}`) {
        return {
          body: {
            ...task,
            subtasks: [{ ...task.subtasks[0], ...(call.body as object) }],
          },
        };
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

type User = ReturnType<typeof userEvent.setup>;
const ask = async (user: User, name: string) => {
  const area = await screen.findByRole("region", { name: "KI" });
  await user.click(within(area).getByRole("button", { name: "KI" }));
  await user.click(await screen.findByRole("menuitem", { name: new RegExp(`^${name}`) }));
  return area;
};

describe("Schreddern in a task (K11)", () => {
  it("shows the steps with their minutes and changes nothing before „Übernehmen“", async () => {
    const user = userEvent.setup();
    const { calls } = shredApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await ask(user, "Schreddern");
    const view = await within(area).findByRole("region", { name: "Schreddern" });
    await within(view).findByRole("button", { name: "3 Schritte übernehmen" });
    expect(within(view).getByText(/3 Schritte gewählt · 60 Min\./)).toBeInTheDocument();
    expect(within(view).getByRole("textbox", { name: "Titel von Schritt 1" })).toHaveValue(
      "Seriennummer notieren",
    );
    expect(calls.filter((call) => call.path.endsWith("/apply"))).toEqual([]);

    // One left out, one edited: the button and the sum follow.
    await user.click(within(view).getByRole("checkbox", { name: "Übernehmen: Verbindung prüfen" }));
    const minutes = within(view).getByRole("textbox", { name: "Minuten für Schritt 2" });
    await user.clear(minutes);
    await user.type(minutes, "30");
    expect(within(view).getByText(/2 Schritte gewählt · 35 Min\./)).toBeInTheDocument();
    await user.click(within(view).getByRole("button", { name: "2 Schritte übernehmen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/shred/apply`,
      body: {
        schritte: [
          { titel: "Seriennummer notieren", minuten: 5 },
          { titel: "Router tauschen", minuten: 30 },
        ],
      },
    });
    expect(
      await within(area).findByText("Die Schritte stehen jetzt in der Checkliste."),
    ).toBeVisible();
    expect(within(area).getByRole("button", { name: "KI" })).toHaveFocus();
  });
});

describe("In Schritte zerlegen at the checklist (V70)", () => {
  it("asks with one click, right where the steps go, and adds them only when asked", async () => {
    const user = userEvent.setup();
    const { calls } = shredApi();
    renderApp(`/tasks/${ID(7)}`);
    const list = await screen.findByRole("region", { name: "Unteraufgaben" });
    const button = await within(list).findByRole("button", { name: "In Schritte zerlegen" });
    // Where the text goes is said before the click (K8).
    expect(button).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    await user.click(button);
    const view = await within(list).findByRole("region", { name: "Schreddern" });
    const take = await within(view).findByRole("button", { name: "3 Schritte übernehmen" });
    expect(calls.filter((call) => call.path.endsWith("/apply"))).toEqual([]);
    await user.click(take);
    expect(
      await within(list).findByText("Die Schritte stehen jetzt in der Checkliste."),
    ).toBeVisible();
    expect(within(list).getByRole("button", { name: "In Schritte zerlegen" })).toHaveFocus();
  });
});

describe("Risiko-Check in a task (K15)", () => {
  it("takes a hint over as a subtask or as a comment, only when asked", async () => {
    const user = userEvent.setup();
    const { calls } = shredApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await ask(user, "Risiko-Check");
    const view = await within(area).findByRole("region", { name: "Risiko-Check" });
    expect(await within(view).findByText("Keine Sicherung")).toBeVisible();
    expect(within(view).getByText("Vorschlag: Mit dem Kunden abstimmen.")).toBeVisible();
    const taken = () =>
      calls.filter(
        (call) =>
          call.method === "POST" &&
          (call.path.endsWith("/subtasks") || call.path.endsWith("/comments")),
      );
    expect(taken()).toEqual([]);

    const [first, second] = within(view).getAllByRole("listitem");
    if (!first || !second) throw new Error("no hints");
    await user.click(within(first).getByRole("button", { name: "Als Unteraufgabe" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/tasks/${ID(7)}/subtasks`,
      body: { title: "Keine Sicherung" },
    });
    expect(
      await within(first).findByRole("button", { name: "Als Unteraufgabe übernommen" }),
    ).toBeDisabled();

    await user.click(within(second).getByRole("button", { name: "Als Kommentar" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/tasks/${ID(7)}/comments`,
      body: {
        body: "Risiko-Check: Termin offen\n\nDas Büro wäre ohne Netz.\n\nVorschlag: Mit dem Kunden abstimmen.",
      },
    });
    expect(taken()).toHaveLength(2);
  });
});

describe("minutes of a checklist item (K11)", () => {
  it("stand next to the item, are set by hand and summed up for what is open", async () => {
    const user = userEvent.setup();
    const { calls } = shredApi();
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByText("noch 20 Min.")).toBeInTheDocument();
    const field = screen.getByRole("textbox", { name: "Minuten für Ersatzgerät aussuchen" });
    expect(field).toHaveValue("20");
    await user.clear(field);
    await user.type(field, "35{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/subtasks/${ID(8)}`,
      body: { minutes: 35 },
    });
    // Emptied, the minutes go.
    await user.clear(field);
    await user.tab();
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/subtasks/${ID(8)}`,
      body: { minutes: null },
    });
  });
});

describe("the scan line while the AI works", () => {
  function Window({ children }: { children: ReactNode }) {
    return <main>{children}</main>;
  }
  function Line() {
    const within = useRef<HTMLParagraphElement>(null);
    return (
      <>
        <p ref={within}>Aufgabe</p>
        <ScanLine within={within} />
      </>
    );
  }

  it("runs once over the window with effects and plays the scan sound once", () => {
    const play = vi.spyOn(sounds, "play");
    const { unmount } = render(
      <UserContext value={TEST_USER}>
        <Window>
          <Line />
        </Window>
      </UserContext>,
    );
    const line = document.querySelector<HTMLElement>("[data-scan-line]");
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line).toHaveClass("pointer-events-none");
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("scan", undefined);
    unmount();
    play.mockRestore();
  });

  it("is not there without effects: only the state of the view says that it works", async () => {
    render(
      <UserContext value={{ ...TEST_USER, effectsEnabled: false }}>
        <Window>
          <Line />
        </Window>
      </UserContext>,
    );
    await waitFor(() => {
      expect(document.querySelector("[data-scan-line]")).toBeNull();
    });
  });
});
