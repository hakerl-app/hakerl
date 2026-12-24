import type {
  AiElaboration,
  AiElaborationResult,
  AiStatus,
  AiSummary,
  ProjectDetails,
  TaskDetails,
} from "@hakerl/shared";
import i18n from "i18next";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { linesOf, planDescription } from "./plan-text";

// The AI in the view of a task (K3, K5, K8). The rules behind it (gate, budget, limits, the
// log, the form of the answer) are tested in apps/api/test/ai-calls.http.spec.ts.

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
const SUMMARY: AiSummary = {
  kurzfassung: "Der Router wird am Freitag getauscht.",
  offenePunkte: ["Ersatzgerät bestellen", "Kunden informieren"],
};
const PLAN: AiElaboration = {
  zusammenfassung: "Der Router wird ersetzt, ohne dass das Büro lange ohne Netz ist.",
  schritte: [
    { titel: "Sicherung der Konfiguration anlegen", hinweis: "Auch die VPN-Profile." },
    { titel: "Neuen Router einrichten", hinweis: "" },
    { titel: "Umstecken und prüfen", hinweis: "Im Wartungsfenster." },
  ],
  voraussetzungen: ["Ersatzgerät ist geliefert", "Wartungsfenster ist bestätigt"],
  risiken: ["Das Büro ist kurz ohne Netz"],
  rueckfallplan: "Den alten Router wieder anschließen.",
  aufwand: "Etwa zwei Stunden",
};
const lines = (...events: object[]) => events.map((event) => `${JSON.stringify(event)}\n`).join("");
/** The answer of the server as it is streamed: two pieces, then the checked result. */
const streamed = (result: AiSummary | AiElaborationResult = SUMMARY) => {
  const text = JSON.stringify(result);
  return lines(
    { type: "delta", text: text.slice(0, 30) },
    { type: "delta", text: text.slice(30) },
    { type: "result", result, remainingToday: 29 },
  );
};

function aiApi(
  options: {
    status?: Partial<AiStatus>;
    task?: Partial<TaskDetails>;
    summary?: (call: MockCall) => { status?: number; body?: unknown; text?: string };
    plan?: (call: MockCall) => { status?: number; body?: unknown; text?: string };
    apply?: (call: MockCall) => { status?: number; body?: unknown };
  } = {},
) {
  const status: AiStatus = {
    available: true,
    blockedBy: null,
    remainingToday: 30,
    images: false,
    voice: false,
    webSearch: false,
    ...options.status,
  };
  return mockApi({
    handler: (call) => {
      if (call.path === `/ai/tasks/${ID(7)}/summary` && call.method === "POST") {
        return options.summary ? options.summary(call) : { text: streamed() };
      }
      if (call.path === `/ai/tasks/${ID(7)}/elaborate` && call.method === "POST") {
        return options.plan ? options.plan(call) : { text: streamed(PLAN) };
      }
      if (call.path === `/ai/tasks/${ID(7)}/elaborate/apply` && call.method === "POST") {
        if (options.apply) return options.apply(call);
        const { subtasks, description } = call.body as { subtasks: string[]; description: string };
        return {
          body: {
            ...task,
            ...options.task,
            description: [task.description, description].filter(Boolean).join("\n\n"),
            subtasks: subtasks.map((title, index) => ({
              id: ID(index + 1),
              title,
              done: false,
              position: index,
            })),
          },
        };
      }
      if (call.path === `/tasks/${ID(7)}/comments` && call.method === "POST") {
        return { status: 201, body: { id: ID(9), ...(call.body as object) } };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...options.task } };
      if (call.path === "/projects") return { body: [project] };
      if (call.path === `/projects/${ID(5)}`) return { body: project };
      if (call.path === `/projects/${ID(5)}/people`) return { body: [] };
      if (call.path.startsWith("/ai/status")) return { body: status };
      return undefined;
    },
  });
}

const aiSection = () => screen.findByRole("region", { name: "KI" });
/** Opens the menu "KI" and chooses a function of it (Phase 8c). */
const ask = async (user: ReturnType<typeof userEvent.setup>, area: HTMLElement, name: string) => {
  await user.click(within(area).getByRole("button", { name: "KI" }));
  await user.click(await screen.findByRole("menuitem", { name: new RegExp(`^${name}`) }));
};
/** The functions the menu "KI" offers, by their names. */
const offered = async (user: ReturnType<typeof userEvent.setup>, area: HTMLElement) => {
  await user.click(within(area).getByRole("button", { name: "KI" }));
  const menu = await screen.findByRole("menu");
  const names = within(menu)
    .getAllByRole("menuitem")
    .map((entry) => entry.firstElementChild?.textContent);
  await user.keyboard("{Escape}");
  return names;
};
/** Asks for a plan and waits until it can be edited. */
const openPlan = async (user: ReturnType<typeof userEvent.setup>) => {
  const area = await aiSection();
  await ask(user, area, "Ausarbeiten");
  const view = await within(area).findByRole("region", { name: "Vorschlag der KI" });
  await within(view).findByRole("button", { name: "Übernehmen" });
  return { area, view };
};

describe("the AI in a task (K3, K5, K8)", () => {
  it("shows no AI at all while it is off, or off for the project (spec 6.2)", async () => {
    for (const blockedBy of ["OFF", "PROJECT_OFF"] as const) {
      const { calls } = aiApi({ status: { available: false, blockedBy } });
      const { unmount } = renderApp(`/tasks/${ID(7)}`);
      await screen.findByRole("region", { name: "Kommentare" });
      await waitFor(() => {
        expect(calls.map((call) => call.path)).toContain(`/ai/status?projectId=${ID(5)}`);
      });
      expect(screen.queryByRole("region", { name: "KI" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "KI" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("offers one button „KI“ with a menu, and says that text goes to Anthropic", async () => {
    const user = userEvent.setup();
    aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    const button = within(area).getByRole("button", { name: "KI" });
    expect(button).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    // No block with a heading of its own (V33): one quiet button below the description.
    expect(within(area).queryByRole("heading")).not.toBeInTheDocument();
    await user.click(button);
    const menu = await screen.findByRole("menu");
    // Each entry with a line that says what it does; the foot says where the text goes.
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((entry) => entry.textContent),
    ).toEqual([
      "AusarbeitenPlan mit Schritten, Risiken und Rückfallplan",
      "SchreddernIn kleine Schritte mit Minuten zerlegen",
      "Risiko-CheckZwei bis drei Stolperfallen finden",
      "ZusammenfassenBeschreibung und Kommentare in wenigen Zeilen",
    ]);
    expect(within(menu).getByText("Sendet den Text an Anthropic.")).toBeVisible();
  });

  it("says why instead of offering the button when the budget or today's calls are used up", async () => {
    for (const [blockedBy, words] of [
      ["BUDGET", /Das Monatsbudget der KI ist erreicht/],
      ["DAILY_LIMIT", /Du hast deine KI-Aufrufe für heute verbraucht/],
    ] as const) {
      aiApi({ status: { available: false, blockedBy, remainingToday: 0 } });
      const { unmount } = renderApp(`/tasks/${ID(7)}`);
      const area = await aiSection();
      expect(within(area).getByText(words)).toBeInTheDocument();
      expect(within(area).queryByRole("button", { name: "KI" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("shows the summary and changes nothing by itself", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/summary`,
      body: undefined,
    });

    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    expect(await within(result).findByText(SUMMARY.kurzfassung)).toBeInTheDocument();
    expect(within(result).getByRole("heading", { name: "Offene Punkte" })).toBeInTheDocument();
    expect(
      within(result)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(SUMMARY.offenePunkte);
    await waitFor(() => {
      expect(within(result).getByRole("status")).toHaveTextContent(
        "Die Zusammenfassung ist fertig.",
      );
    });
    // Nothing was written: only the call itself went to the server.
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(1);
    // The status of the AI is asked again: the call counted against today's calls.
    await waitFor(() => {
      expect(calls.filter((call) => call.path.startsWith("/ai/status")).length).toBeGreaterThan(1);
    });
  });

  it("keeps the summary as a comment when the user says so, and only then", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await user.click(
      await within(result).findByRole("button", { name: "Als Kommentar speichern" }),
    );
    expect(calls).toContainEqual({
      method: "POST",
      path: `/tasks/${ID(7)}/comments`,
      body: {
        body: [
          "Zusammenfassung (KI): Der Router wird am Freitag getauscht.",
          "",
          "Offene Punkte:",
          "- Ersatzgerät bestellen",
          "- Kunden informieren",
        ].join("\n"),
      },
    });
    expect(await within(result).findByText("Als Kommentar gespeichert.")).toBeVisible();
    // Saved once: the button is gone, the way out is "Schließen".
    expect(
      within(result).queryByRole("button", { name: "Als Kommentar speichern" }),
    ).not.toBeInTheDocument();
    await user.click(within(result).getByRole("button", { name: "Schließen" }));
    expect(
      within(area).queryByRole("region", { name: "Zusammenfassung der KI" }),
    ).not.toBeInTheDocument();
  });

  it("puts the summary away on 'Verwerfen' without saving anything", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await user.click(await within(result).findByRole("button", { name: "Verwerfen" }));
    expect(
      within(area).queryByRole("region", { name: "Zusammenfassung der KI" }),
    ).not.toBeInTheDocument();
    expect(
      calls.filter((call) => call.path.endsWith("/comments") && call.method === "POST"),
    ).toEqual([]);
  });

  it("lets a reader see the summary but not keep it", async () => {
    const user = userEvent.setup();
    aiApi({ task: { role: "READ" } });
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    expect(await within(result).findByText(SUMMARY.kurzfassung)).toBeInTheDocument();
    await within(result).findByRole("button", { name: "Verwerfen" });
    expect(
      within(result).queryByRole("button", { name: "Als Kommentar speichern" }),
    ).not.toBeInTheDocument();
  });

  it("says that nothing is open when the list is empty", async () => {
    const user = userEvent.setup();
    aiApi({
      summary: () => ({ text: streamed({ kurzfassung: "Alles erledigt.", offenePunkte: [] }) }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    expect(await within(result).findByText("Keine offenen Punkte.")).toBeInTheDocument();
  });

  it("says in words why a call was refused, and offers another try", async () => {
    const user = userEvent.setup();
    let tries = 0;
    const { calls } = aiApi({
      summary: () => {
        tries += 1;
        return tries === 1
          ? { status: 429, body: { statusCode: 429, code: "AI_RATE_LIMITED" } }
          : { text: streamed() };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await waitFor(() => {
      expect(within(result).getByRole("alert")).toHaveTextContent(/zu viele KI-Aufrufe/);
    });
    await user.click(within(result).getByRole("button", { name: "Noch einmal versuchen" }));
    expect(await within(result).findByText(SUMMARY.kurzfassung)).toBeInTheDocument();
    expect(calls.filter((call) => call.path.endsWith("/summary"))).toHaveLength(2);
  });

  it("says that nothing was changed when the answer was unusable or broke off", async () => {
    const user = userEvent.setup();
    const answers = [
      // The answer had begun, then the server found it unusable.
      lines({ type: "delta", text: '{"kurz' }, { type: "error", code: "AI_INVALID_ANSWER" }),
      // The lines end without a result: the connection broke.
      lines({ type: "delta", text: '{"kurzfassung": "Der Rou' }),
    ];
    aiApi({ summary: () => ({ text: answers.shift() ?? "" }) });
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await waitFor(() => {
      expect(within(result).getByRole("alert")).toHaveTextContent(
        "Die Antwort der KI war nicht brauchbar. Es wurde nichts geändert.",
      );
    });
    // What had arrived of the unusable answer is not left standing.
    expect(within(result).queryByText(/kurz/)).not.toBeInTheDocument();
    await user.click(within(result).getByRole("button", { name: "Noch einmal versuchen" }));
    await waitFor(() => {
      expect(within(result).getByRole("alert")).toHaveTextContent(
        /Der Server ist nicht erreichbar/,
      );
    });
  });
});

describe("the text a plan adds to the description (K1, K5)", () => {
  const t = i18n.t.bind(i18n);

  it("writes the kept parts as one section, in a fixed order", () => {
    expect(
      planDescription(t, {
        summary: "Der Router wird ersetzt.",
        prerequisites: ["Ersatzgerät ist geliefert", "Wartungsfenster ist bestätigt"],
        risks: ["Das Büro ist kurz ohne Netz"],
        fallback: "Den alten Router wieder anschließen.",
        effort: "Etwa zwei Stunden",
        hints: [
          { title: "Sicherung anlegen", hint: "Auch die VPN-Profile." },
          { title: "Ohne Hinweis", hint: "" },
        ],
      }),
    ).toBe(
      [
        "## Ausarbeitung (KI)",
        "Der Router wird ersetzt.",
        "**Voraussetzungen**\n\n- Ersatzgerät ist geliefert\n- Wartungsfenster ist bestätigt",
        "**Risiken**\n\n- Das Büro ist kurz ohne Netz",
        "**Rückfallplan**\n\nDen alten Router wieder anschließen.",
        "**Aufwand:** Etwa zwei Stunden",
        "**Hinweise zu den Schritten**\n\n- Sicherung anlegen: Auch die VPN-Profile.",
      ].join("\n\n"),
    );
  });

  it("leaves out what is not kept or empty, and is empty without any part", () => {
    expect(
      planDescription(t, {
        summary: null,
        prerequisites: [],
        risks: null,
        fallback: "  ",
        effort: "Ein halber Tag",
        hints: [],
      }),
    ).toBe("## Ausarbeitung (KI)\n\n**Aufwand:** Ein halber Tag");
    expect(
      planDescription(t, {
        summary: " ",
        prerequisites: null,
        risks: [" "],
        fallback: null,
        effort: null,
        hints: [{ title: "Schritt", hint: "" }],
      }),
    ).toBe("");
  });

  it("ends with the sources as links that nothing in a title can break (K10)", () => {
    expect(
      planDescription(t, {
        summary: "Kurz.",
        prerequisites: null,
        risks: null,
        fallback: null,
        effort: null,
        hints: [],
        sources: [
          { title: "Umzug [neu](https://boese.example)", url: "https://help.example.com/a_(b)" },
        ],
      }),
    ).toBe(
      [
        "## Ausarbeitung (KI)",
        "Kurz.",
        "**Quellen**",
        "- [Umzug \\[neu\\](https://boese.example)](<https://help.example.com/a_(b)>)",
      ].join("\n\n"),
    );
  });

  it("reads one point per line, with or without a list sign", () => {
    expect(linesOf("- eins\n\n  * zwei  \n• drei\nvier")).toEqual(["eins", "zwei", "drei", "vier"]);
    expect(linesOf("  \n")).toEqual([]);
  });
});

describe("Aufgabe ausarbeiten in a task (K1, K5)", () => {
  it("is offered to people who may change the task; a reader only gets the summary", async () => {
    const user = userEvent.setup();
    aiApi();
    const first = renderApp(`/tasks/${ID(7)}`);
    expect(await offered(user, await aiSection())).toContain("Ausarbeiten");
    first.unmount();

    aiApi({ task: { role: "READ" } });
    renderApp(`/tasks/${ID(7)}`);
    expect(await offered(user, await aiSection())).toEqual(["Zusammenfassen"]);
  });

  it("shows the plan to edit and changes nothing before 'Übernehmen'", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const { view } = await openPlan(user);
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/elaborate`,
      body: undefined,
    });
    // Every step can be edited and left out; its hint stands below it.
    for (const [number, title] of [
      [1, "Sicherung der Konfiguration anlegen"],
      [2, "Neuen Router einrichten"],
      [3, "Umstecken und prüfen"],
    ] as const) {
      expect(within(view).getByRole("textbox", { name: `Schritt ${String(number)}` })).toHaveValue(
        title,
      );
      expect(
        within(view).getByRole("checkbox", { name: `Schritt ${String(number)} übernehmen` }),
      ).toBeChecked();
    }
    expect(within(view).getByText("Auch die VPN-Profile.")).toBeInTheDocument();
    // The rest, each part with its own box and its text.
    for (const name of [
      "Zusammenfassung",
      "Voraussetzungen",
      "Risiken",
      "Rückfallplan",
      "Aufwand",
    ]) {
      expect(within(view).getByRole("checkbox", { name })).toBeChecked();
    }
    expect(within(view).getByRole("textbox", { name: "Text: Voraussetzungen" })).toHaveValue(
      "Ersatzgerät ist geliefert\nWartungsfenster ist bestätigt",
    );
    expect(within(view).getByRole("textbox", { name: "Text: Aufwand" })).toHaveValue(
      "Etwa zwei Stunden",
    );
    expect(within(view).getByRole("checkbox", { name: "Hinweise zu den Schritten" })).toBeChecked();
    // What "Übernehmen" will do is said before it is done.
    expect(within(view).getByRole("button", { name: "Übernehmen" })).toHaveAccessibleDescription(
      "3 Schritte werden Unteraufgaben. Die Beschreibung bekommt am Ende einen Abschnitt.",
    );
    // Only the call itself went to the server so far.
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(1);
  });

  it("takes over what is kept, as it was edited, and gives the focus back to the button", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const { area, view } = await openPlan(user);

    // The second step is left out, the third renamed; risks and hints are left out.
    await user.click(within(view).getByRole("checkbox", { name: "Schritt 2 übernehmen" }));
    const third = within(view).getByRole("textbox", { name: "Schritt 3" });
    await user.clear(third);
    await user.type(third, "Umstecken, prüfen, dokumentieren");
    await user.click(within(view).getByRole("checkbox", { name: "Risiken" }));
    await user.click(within(view).getByRole("checkbox", { name: "Hinweise zu den Schritten" }));
    const effort = within(view).getByRole("textbox", { name: "Text: Aufwand" });
    await user.clear(effort);
    await user.type(effort, "Ein halber Tag");
    expect(within(view).getByRole("button", { name: "Übernehmen" })).toHaveAccessibleDescription(
      "2 Schritte werden Unteraufgaben. Die Beschreibung bekommt am Ende einen Abschnitt.",
    );

    await user.click(within(view).getByRole("button", { name: "Übernehmen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/elaborate/apply`,
      body: {
        subtasks: ["Sicherung der Konfiguration anlegen", "Umstecken, prüfen, dokumentieren"],
        description: [
          "## Ausarbeitung (KI)",
          "Der Router wird ersetzt, ohne dass das Büro lange ohne Netz ist.",
          "**Voraussetzungen**\n\n- Ersatzgerät ist geliefert\n- Wartungsfenster ist bestätigt",
          "**Rückfallplan**\n\nDen alten Router wieder anschließen.",
          "**Aufwand:** Ein halber Tag",
        ].join("\n\n"),
      },
    });
    // The suggestion is gone, the task shows what was taken over, and the page says so.
    await waitFor(() => {
      expect(
        within(area).queryByRole("region", { name: "Vorschlag der KI" }),
      ).not.toBeInTheDocument();
    });
    expect(within(area).getByText("Der Vorschlag wurde übernommen.")).toBeVisible();
    // The new checklist items are there, as fields like any other item.
    expect(await screen.findByDisplayValue("Umstecken, prüfen, dokumentieren")).toBeInTheDocument();
    expect(within(area).getByRole("button", { name: "KI" })).toHaveFocus();
  });

  it("takes over nothing when nothing is selected", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const { view } = await openPlan(user);
    for (const box of within(view).getAllByRole("checkbox")) await user.click(box);
    expect(within(view).getByText("Nichts ist ausgewählt.")).toBeInTheDocument();
    const apply = within(view).getByRole("button", { name: "Übernehmen" });
    expect(apply).toHaveAttribute("aria-disabled", "true");
    await user.click(apply);
    expect(calls.filter((call) => call.path.endsWith("/apply"))).toEqual([]);
    // A step without a title counts as left out as well.
    await user.click(within(view).getByRole("checkbox", { name: "Schritt 1 übernehmen" }));
    await user.clear(within(view).getByRole("textbox", { name: "Schritt 1" }));
    expect(within(view).getByText("Nichts ist ausgewählt.")).toBeInTheDocument();
  });

  it("puts the plan away on 'Verwerfen', changes nothing and keeps the focus", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const { area, view } = await openPlan(user);
    await user.click(within(view).getByRole("button", { name: "Verwerfen" }));
    expect(
      within(area).queryByRole("region", { name: "Vorschlag der KI" }),
    ).not.toBeInTheDocument();
    expect(calls.filter((call) => call.path.endsWith("/apply"))).toEqual([]);
    expect(within(area).getByRole("button", { name: "KI" })).toHaveFocus();
    expect(within(area).queryByText("Der Vorschlag wurde übernommen.")).not.toBeInTheDocument();
  });

  it("says why taking over failed and keeps the plan as it was edited", async () => {
    const user = userEvent.setup();
    aiApi({
      apply: () => ({ status: 400, body: { statusCode: 400, code: "DESCRIPTION_TOO_LONG" } }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const { view } = await openPlan(user);
    const first = within(view).getByRole("textbox", { name: "Schritt 1" });
    await user.clear(first);
    await user.type(first, "Eigener Titel");
    await user.click(within(view).getByRole("button", { name: "Übernehmen" }));
    await waitFor(() => {
      expect(within(view).getByRole("alert")).toHaveTextContent(/Die Beschreibung würde zu lang/);
    });
    expect(first).toHaveValue("Eigener Titel");
  });

  it("offers no part the AI left empty", async () => {
    const user = userEvent.setup();
    aiApi({
      plan: () => ({
        text: streamed({ ...PLAN, risiken: [], rueckfallplan: "", schritte: [PLAN.schritte[1]!] }),
      }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const { view } = await openPlan(user);
    expect(within(view).queryByRole("checkbox", { name: "Risiken" })).not.toBeInTheDocument();
    expect(within(view).queryByRole("checkbox", { name: "Rückfallplan" })).not.toBeInTheDocument();
    // No step has a hint: there is nothing to keep of hints.
    expect(
      within(view).queryByRole("checkbox", { name: "Hinweise zu den Schritten" }),
    ).not.toBeInTheDocument();
    expect(within(view).getByRole("checkbox", { name: "Zusammenfassung" })).toBeChecked();
  });
});

describe("the focus after a summary is put away (K3)", () => {
  it("keeps the user's words in the field when saving them was refused and a section is taken over", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard(" Dazu ein eigener Satz.");
    // Going on to the AI leaves the field: the user's own words are sent at once (V11).
    const { view } = await openPlan(user);
    expect(
      calls.find((call) => call.method === "PATCH" && call.path === `/tasks/${ID(7)}`)?.body,
    ).toEqual({ description: "Der alte Router fällt oft aus. Dazu ein eigener Satz." });
    // The server of this test takes no changes of a task: the field is back with the words.
    const field = await waitFor(() => {
      const found = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Beschreibung" });
      expect(found.tagName).toBe("TEXTAREA");
      return found;
    });
    await user.click(within(view).getByRole("button", { name: "Übernehmen" }));
    // The field follows what is stored now: the user's own words stay, the new section
    // stands behind them. Leaving the field again would not write over the section.
    await waitFor(() => {
      expect(field.value).toContain("## Ausarbeitung (KI)");
    });
    expect(field.value.startsWith("Der alte Router fällt oft aus. Dazu ein eigener Satz.")).toBe(
      true,
    );
    // The field came back by itself, so it did not take the focus from where the user is.
    expect(field).not.toHaveFocus();
  });

  it("says so when the kept text is too long for one takeover, instead of failing", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi({
      plan: () => ({
        text: streamed({
          ...PLAN,
          voraussetzungen: Array.from({ length: 16 }, (_, index) => `${index} ${"x".repeat(990)}`),
        }),
      }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const { view } = await openPlan(user);
    const apply = within(view).getByRole("button", { name: "Übernehmen" });
    expect(apply).toHaveAccessibleDescription(/zu lang.*15\.000 Zeichen/);
    expect(apply).toHaveAttribute("aria-disabled", "true");
    await user.click(apply);
    expect(calls.some((call) => call.path.endsWith("/elaborate/apply"))).toBe(false);
    // Without the long part it goes through.
    await user.click(within(view).getByRole("checkbox", { name: "Voraussetzungen" }));
    expect(apply).toHaveAccessibleDescription(/^3 Schritte werden Unteraufgaben\./);
    expect(apply).not.toHaveAttribute("aria-disabled");
  });

  it("keeps the focus in the view when another try is asked for", async () => {
    const user = userEvent.setup();
    let tries = 0;
    aiApi({
      summary: () => {
        tries += 1;
        return tries === 1
          ? { status: 429, body: { statusCode: 429, code: "AI_RATE_LIMITED" } }
          : { text: streamed() };
      },
      plan: () => {
        tries += 1;
        return tries === 3
          ? { status: 429, body: { statusCode: 429, code: "AI_RATE_LIMITED" } }
          : { text: streamed(PLAN) };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await user.click(await within(result).findByRole("button", { name: "Noch einmal versuchen" }));
    // The button is gone with the failure; the view it stood in has the focus now.
    expect(result).toHaveFocus();
    await within(result).findByText(SUMMARY.kurzfassung);
    expect(result).toHaveFocus();
    await user.click(within(result).getByRole("button", { name: "Verwerfen" }));

    await ask(user, area, "Ausarbeiten");
    const plan = await within(area).findByRole("region", { name: "Vorschlag der KI" });
    await user.click(await within(plan).findByRole("button", { name: "Noch einmal versuchen" }));
    expect(plan).toHaveFocus();
  });

  it("gives the focus to the sentence about the limit when the buttons are gone", async () => {
    const user = userEvent.setup();
    let status: AiStatus = {
      available: true,
      blockedBy: null,
      remainingToday: 1,
      images: false,
      voice: false,
      webSearch: false,
    };
    mockApi({
      handler: (call) => {
        if (call.path === `/ai/tasks/${ID(7)}/summary` && call.method === "POST") {
          // The last call of the day.
          status = {
            available: false,
            blockedBy: "DAILY_LIMIT",
            remainingToday: 0,
            images: false,
            voice: false,
            webSearch: false,
          };
          return { text: streamed() };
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
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await within(result).findByText(SUMMARY.kurzfassung);
    await user.click(within(result).getByRole("button", { name: "Verwerfen" }));
    const sentence = await within(area).findByText(
      "Du hast deine KI-Aufrufe für heute verbraucht. Morgen geht es weiter.",
    );
    await waitFor(() => {
      expect(sentence).toHaveFocus();
    });
  });

  it("goes back to the button that asked for it", async () => {
    const user = userEvent.setup();
    aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await aiSection();
    const button = within(area).getByRole("button", { name: "KI" });
    await ask(user, area, "Zusammenfassen");
    const result = await within(area).findByRole("region", { name: "Zusammenfassung der KI" });
    await user.click(await within(result).findByRole("button", { name: "Verwerfen" }));
    expect(button).toHaveFocus();
  });
});

describe("Websuche beim Ausarbeiten (K10)", () => {
  const SOURCE = { title: "Umzug des Controllers", url: "https://help.example.com/umzug" };
  const choice = { name: /^Dabei im Netz nachschlagen/ };
  const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(await aiSection()).getByRole("button", { name: "KI" }));
    return screen.findByRole("menu");
  };

  it("is not offered while the admin does not allow it", async () => {
    const user = userEvent.setup();
    aiApi();
    renderApp(`/tasks/${ID(7)}`);
    const menu = await openMenu(user);
    expect(within(menu).queryByRole("menuitemcheckbox")).not.toBeInTheDocument();
  });

  it("is off until it is ticked, then goes with the call; the sources are links", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi({
      status: { webSearch: true },
      plan: (call) =>
        call.body
          ? {
              text: `${JSON.stringify({ type: "search", query: "Router Umzug" })}\n${streamed({ ...PLAN, quellen: [SOURCE] })}`,
            }
          : { text: streamed(PLAN) },
    });
    renderApp(`/tasks/${ID(7)}`);
    const menu = await openMenu(user);
    const web = within(menu).getByRole("menuitemcheckbox", choice);
    expect(web).toHaveAttribute("aria-checked", "false");
    expect(web).toHaveTextContent("Die Suchwörter verlassen das Haus.");
    await user.click(web);
    // The menu stays open: the tick alone starts nothing.
    expect(web).toHaveAttribute("aria-checked", "true");
    expect(calls.some((call) => call.path.endsWith("/elaborate"))).toBe(false);
    await user.click(within(menu).getByRole("menuitem", { name: /^Ausarbeiten/ }));

    const view = await screen.findByRole("region", { name: "Vorschlag der KI" });
    const link = await within(view).findByRole("link", { name: /Umzug des Controllers/ });
    expect(link).toHaveAttribute("href", SOURCE.url);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/elaborate`,
      body: { web: true },
    });
    // They go into the description, unless they are left out.
    await user.click(within(view).getByRole("button", { name: "Übernehmen" }));
    const applied = calls.find((call) => call.path.endsWith("/elaborate/apply"));
    expect((applied?.body as { description: string }).description).toMatch(
      /\*\*Quellen\*\*\n\n- \[Umzug des Controllers\]\(<https:\/\/help\.example\.com\/umzug>\)$/,
    );
  });

  it("says when nothing from the web was used", async () => {
    const user = userEvent.setup();
    aiApi({
      status: { webSearch: true },
      plan: () => ({ text: streamed({ ...PLAN, quellen: [] }) }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitemcheckbox", choice));
    await user.click(within(menu).getByRole("menuitem", { name: /^Ausarbeiten/ }));
    expect(
      await screen.findByText("Aus dem Netz ist nichts in den Vorschlag eingeflossen."),
    ).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Quellen" })).not.toBeInTheDocument();
  });
});
