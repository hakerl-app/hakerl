import type {
  AiExtend,
  AiProjectStatus,
  AiStatus,
  BoardInfo,
  ColumnInfo,
  ProjectDetails,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// The AI for a project that exists (V67): "KI" in the header with "Aufgaben ergänzen" (K18)
// and "Stand" (K19). The rules at the server are tested in apps/api/test/ai-board.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const project: ProjectDetails = {
  id: ID(5),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: { id: TEST_USER.id, name: "Anna Kern", initials: "AK" },
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const open: ColumnInfo = { id: ID(11), name: "Offen", position: 0, done: false };
const work: ColumnInfo = { id: ID(12), name: "In Arbeit", position: 1, done: false };
const done: ColumnInfo = { id: ID(14), name: "Erledigt", position: 2, done: true };
const board: BoardInfo = { columns: [open, work, done], tasks: [] };

const PROPOSAL: AiExtend = {
  aufgaben: [
    {
      titel: "Abnahme vereinbaren",
      beschreibung: "Mit dem Kunden.",
      spalteId: open.id,
      faelligInTagen: null,
      unteraufgaben: ["Checkliste", "Einladung"],
    },
    {
      titel: "Übergabe schreiben",
      beschreibung: "",
      spalteId: open.id,
      faelligInTagen: null,
      unteraufgaben: [],
    },
  ],
};
const STATUS: AiProjectStatus = {
  stand: "Das Projekt läuft.",
  auffaelligkeiten: ["Eine Aufgabe ist überfällig."],
  naechsteSchritte: ["Router tauschen."],
};
const streamed = (result: object) =>
  [
    { type: "delta", text: JSON.stringify(result).slice(0, 30) },
    { type: "result", result, remainingToday: 29 },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");

function boardApi(changes: Partial<ProjectDetails> = {}, status: Partial<AiStatus> = {}) {
  const current = { ...project, ...changes };
  const ai: AiStatus = {
    available: true,
    blockedBy: null,
    remainingToday: 30,
    images: false,
    voice: false,
    webSearch: false,
    ...status,
  };
  return mockApi({
    handler: ({ method, path, body }) => {
      if (method === "GET" && path === "/projects") return { body: [current] };
      if (method === "GET" && path === `/projects/${project.id}`) return { body: current };
      if (method === "GET" && path === `/projects/${project.id}/board`) return { body: board };
      if (method === "GET" && path === "/customers?status=ACTIVE") return { body: [] };
      if (method === "GET" && path.startsWith("/ai/status")) return { body: ai };
      if (path === `/ai/projects/${project.id}/extend`) return { text: streamed(PROPOSAL) };
      if (path === `/ai/projects/${project.id}/status`) return { text: streamed(STATUS) };
      if (path === `/ai/projects/${project.id}/extend/apply`) {
        const { tasks } = body as { tasks: unknown[] };
        return { status: 201, body: { projectId: project.id, count: tasks.length } };
      }
      return undefined;
    },
  });
}
const openAi = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: "KI" }));
  return screen.findByRole("dialog", { name: /^KI für diese/ });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the AI for a project that exists (V67)", () => {
  it("proposes tasks and creates the chosen ones as they were edited (K18, K5)", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    const dialog = await openAi(user);
    const start = within(dialog).getByRole("button", { name: "Aufgaben vorschlagen" });
    expect(start).toHaveAccessibleDescription(/an Anthropic/);
    await user.type(
      within(dialog).getByRole("textbox", { name: "Was soll dazukommen? (optional)" }),
      "Alles für die Abnahme",
    );
    // Opening the dialog sends nothing.
    expect(calls.some((call) => call.path.startsWith("/ai/projects"))).toBe(false);
    await user.click(start);
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/projects/${project.id}/extend`,
      body: { wish: "Alles für die Abnahme" },
    });

    const title = await within(dialog).findByRole("textbox", { name: "Titel von Aufgabe 1" });
    await user.clear(title);
    await user.type(title, "Abnahme am Freitag");
    await choose(
      user,
      within(dialog).getByRole("combobox", { name: "Spalte der Aufgabe 1" }),
      "In Arbeit",
    );
    await user.click(within(dialog).getByRole("checkbox", { name: "Aufgabe 2 anlegen" }));
    await user.click(within(dialog).getByRole("button", { name: "1 Aufgabe anlegen" }));
    expect(await within(dialog).findByText("1 Aufgabe angelegt.")).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/projects/${project.id}/extend/apply`,
      body: {
        tasks: [
          {
            title: "Abnahme am Freitag",
            description: "Mit dem Kunden.",
            columnId: work.id,
            due: null,
            subtasks: ["Checkliste", "Einladung"],
          },
        ],
      },
    });
  });

  it("says how the project stands (K19) and keeps the proposals meanwhile", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    const dialog = await openAi(user);
    await user.click(within(dialog).getByRole("button", { name: "Aufgaben vorschlagen" }));
    await within(dialog).findByRole("textbox", { name: "Titel von Aufgabe 2" });
    await user.click(within(dialog).getByRole("radio", { name: "Stand" }));
    await user.click(within(dialog).getByRole("button", { name: "Stand beschreiben" }));
    expect(await within(dialog).findByText("Das Projekt läuft.")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Fällt auf" })).toBeInTheDocument();
    expect(within(dialog).getByText("Router tauschen.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Aufgaben ergänzen" }));
    expect(within(dialog).getByRole("textbox", { name: "Titel von Aufgabe 2" })).toBeVisible();
    expect(calls.filter((call) => call.path.endsWith("/apply"))).toEqual([]);
  });

  it("offers a reader only „Stand“", async () => {
    const user = userEvent.setup();
    boardApi({ role: "READ" });
    renderApp(`/projects/${project.id}`);
    const dialog = await openAi(user);
    expect(within(dialog).getByRole("button", { name: "Stand beschreiben" })).toBeVisible();
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Aufgaben vorschlagen" })).toBeNull();
  });

  it("leads on to a text or a picture, with this project as the target", async () => {
    const user = userEvent.setup();
    boardApi({ kind: "LIST" });
    renderApp(`/projects/${project.id}`);
    const dialog = await openAi(user);
    expect(dialog).toHaveAccessibleName("KI für diese Liste");
    await user.click(within(dialog).getByRole("button", { name: "Aus Text oder Bild" }));
    const capture = await screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
    await waitFor(() => {
      expect(within(capture).getByRole("combobox", { name: "Wohin" })).toHaveTextContent(
        "Kunden-Onboarding",
      );
    });
    expect(screen.queryByRole("dialog", { name: "KI für diese Liste" })).toBeNull();
  });

  it("is not there while the AI is off, and says when the budget is used up", async () => {
    const user = userEvent.setup();
    boardApi({}, { available: false, blockedBy: "PROJECT_OFF" });
    const off = renderApp(`/projects/${project.id}`);
    await screen.findByRole("heading", { level: 2, name: "Offen" });
    expect(screen.queryByRole("button", { name: "KI" })).toBeNull();
    off.unmount();
    vi.unstubAllGlobals();

    boardApi({}, { available: false, blockedBy: "BUDGET" });
    renderApp(`/projects/${project.id}`);
    const dialog = await openAi(user);
    expect(within(dialog).getAllByText(/Das Monatsbudget der KI ist erreicht/)[0]).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Aufgaben vorschlagen" })).toBeNull();
  });
});
