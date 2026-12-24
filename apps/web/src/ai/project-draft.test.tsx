import {
  addDays,
  type AiProjectDraft,
  type AiStatus,
  dateInZone,
  type ProjectDetails,
} from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { arrivedProject } from "./project-draft-arrived";
import { setDate } from "@/test/date";
import { choose, offered } from "@/test/select";

// "Projekt erzeugen" on the page for a new project (K2, K5, K8). What the model gets, the
// gate and the creation itself are tested in apps/api/test/ai-project.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const anna = { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials };
const created: ProjectDetails = {
  id: ID(5),
  name: "Umzug Berger",
  kind: "PROJECT",
  visibility: "TEAM",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const DRAFT: AiProjectDraft = {
  name: "Umzug der Kanzlei Berger",
  spalten: ["Offen", "In Arbeit", "Erledigt"],
  aufgaben: [
    {
      titel: "Bestand aufnehmen",
      beschreibung: "Geräte und Leitungen erfassen.",
      spalte: "Offen",
      faelligInTagen: 3,
      unteraufgaben: ["Arbeitsplätze zählen", "Netzwerkplan holen"],
    },
    {
      titel: "Internetanschluss bestellen",
      beschreibung: "",
      spalte: "In Arbeit",
      faelligInTagen: null,
      unteraufgaben: [],
    },
  ],
  meilensteine: [{ titel: "Umzugstag", faelligInTagen: 30 }],
};
const TEXT = "Die Kanzlei zieht im Jänner um. Netz und Telefon müssen mit.";
const today = () => dateInZone(new Date(), TEST_USER.timezone);
const lines = (...events: object[]) => events.map((event) => `${JSON.stringify(event)}\n`).join("");
const streamed = (result: AiProjectDraft = DRAFT) => {
  const text = JSON.stringify(result);
  return lines(
    { type: "delta", text: text.slice(0, 40) },
    { type: "delta", text: text.slice(40) },
    { type: "result", result, remainingToday: 29 },
  );
};

function draftApi(
  options: {
    status?: Partial<AiStatus>;
    draft?: (call: MockCall) => { status?: number; body?: unknown; text?: string };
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
  const api = mockApi({
    handler: (call) => {
      if (call.path === "/ai/project" && call.method === "POST") {
        return options.draft ? options.draft(call) : { text: streamed() };
      }
      if (call.path === "/ai/project/apply" && call.method === "POST") {
        return options.apply ? options.apply(call) : { status: 201, body: created };
      }
      if (call.method !== "GET") return undefined;
      if (call.path.startsWith("/ai/status")) return { body: status };
      if (call.path === "/customers?status=ACTIVE") {
        return { body: [{ id: ID(8), name: "Kanzlei Berger", code: "BER", status: "ACTIVE" }] };
      }
      if (call.path === `/projects/${ID(5)}`) return { body: created };
      if (call.path === `/projects/${ID(5)}/people`) return { body: [] };
      return undefined;
    },
  });
  return {
    ...api,
    /** Changes what the server says about the AI from now on. */
    setStatus: (change: Partial<AiStatus>) => {
      Object.assign(status, change);
    },
  };
}

/** Chooses "Mit KI" at the top of the page (V17) and returns the form that shows then. */
const aiSection = async () => {
  const way = await screen.findByRole("radio", { name: "Mit KI" });
  if (!(way as HTMLInputElement).checked) fireEvent.click(way);
  return screen.findByRole("region", { name: "Mit KI entwerfen" });
};
const draftCard = () => screen.findByRole("region", { name: "Entwurf der KI" });
/** Describes the project and asks for a draft; returns the card with the finished draft. */
async function askForDraft(user: ReturnType<typeof userEvent.setup>) {
  const area = await aiSection();
  await user.type(within(area).getByLabelText("Worum geht es?"), TEXT);
  await user.click(within(area).getByRole("button", { name: "Entwurf erzeugen" }));
  const card = await draftCard();
  await within(card).findByText("Der Entwurf ist fertig. Bearbeite ihn und lege das Projekt an.");
  return card;
}

describe("Projekt erzeugen on the page Neues Projekt (K2, K5, K8)", () => {
  it("shows no AI at all while it is off, and none for a list", async () => {
    const { calls } = draftApi({ status: { available: false, blockedBy: "OFF" } });
    const { unmount } = renderApp("/projects/new");
    await screen.findByLabelText("Name des Projekts");
    await waitFor(() => {
      expect(calls.map((call) => call.path)).toContain("/ai/status");
    });
    expect(screen.queryByRole("region", { name: "Mit KI entwerfen" })).not.toBeInTheDocument();
    // Without usable AI the choice has no way "Mit KI" either (V17).
    const ways = await screen.findByRole("radiogroup", { name: "Wie das Projekt entsteht" });
    expect(within(ways).queryByRole("radio", { name: "Mit KI" })).toBeNull();
    unmount();

    // A list has no board: no draft for it. The choice goes away with the kind.
    const user = userEvent.setup();
    draftApi();
    renderApp("/projects/new");
    await screen.findByRole("radiogroup", { name: "Wie das Projekt entsteht" });
    await user.click(screen.getByRole("radio", { name: /^Liste/ }));
    expect(screen.queryByRole("radiogroup", { name: "Wie das Projekt entsteht" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Mit KI entwerfen" })).not.toBeInTheDocument();
  });

  it("shows one form at a time behind „Von Hand“ and „Mit KI“; every label stands once (V17)", async () => {
    const user = userEvent.setup();
    draftApi();
    renderApp("/projects/new");
    /** The labels in sight: of fields and of groups. */
    const labels = () =>
      [...document.querySelectorAll("main legend, main .field-label")]
        .filter((node) => node.closest("[hidden]") === null)
        .map((node) => node.textContent);
    const twice = () => labels().filter((label, place) => labels().indexOf(label) !== place);

    const way = await screen.findByRole("radiogroup", { name: "Wie das Projekt entsteht" });
    await within(way).findByRole("radio", { name: "Mit KI" });
    expect(
      within(way)
        .getAllByRole("radio")
        .map((radio) => radio.parentElement?.textContent),
    ).toEqual(["Von Hand", "Mit KI", "Aus Datei"]);
    // By hand comes first: the usual form, and nothing of the other one.
    expect(within(way).getByRole("radio", { name: "Von Hand" })).toBeChecked();
    expect(labels()).toEqual(["Art", "Name des Projekts", "Sichtbarkeit", "Kunde", "Farbe"]);
    // (The other form stays on the page, out of sight and out of reach.)
    expect(screen.getByLabelText("Worum geht es?")).not.toBeVisible();
    const name = screen.getByLabelText("Name des Projekts");
    await user.type(name, "Schon getippt");

    // With the AI: its form alone.
    await user.click(within(way).getByRole("radio", { name: "Mit KI" }));
    expect(name).not.toBeVisible();
    expect(screen.getByLabelText("Worum geht es?")).toBeVisible();
    expect(labels()).toContain("Worum geht es?");
    expect(twice()).toEqual([]);

    // A draft on the page is the one form there; the request steps aside.
    const card = await askForDraft(user);
    expect(screen.getByLabelText("Worum geht es?")).not.toBeVisible();
    expect(within(card).getByLabelText("Name des Projekts")).toBeVisible();
    expect(twice()).toEqual([]);

    // Back by hand, what was typed there is still there.
    await user.click(within(way).getByRole("radio", { name: "Von Hand" }));
    expect(name).toBeVisible();
    expect(name).toHaveValue("Schon getippt");
    expect(twice()).toEqual([]);
  });

  it("keeps the description for the AI when „Liste“ is chosen in between (review of step 4)", async () => {
    const user = userEvent.setup();
    draftApi();
    renderApp("/projects/new");
    const area = await aiSection();
    await user.type(within(area).getByLabelText("Worum geht es?"), "Umzug der Kanzlei im Jänner");
    await user.click(screen.getByRole("radio", { name: "Von Hand" }));
    await user.click(screen.getByRole("radio", { name: /^Liste/ }));
    await user.click(screen.getByRole("radio", { name: /^Projekt/ }));
    const again = await aiSection();
    expect(within(again).getByLabelText("Worum geht es?")).toHaveValue(
      "Umzug der Kanzlei im Jänner",
    );
  });

  it("says at the button that text goes to Anthropic, and asks for a real description", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const area = await aiSection();
    const button = within(area).getByRole("button", { name: "Entwurf erzeugen" });
    expect(button).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    await user.type(within(area).getByLabelText("Worum geht es?"), "Umzug");
    await user.click(button);
    const field = within(area).getByLabelText("Worum geht es?");
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(
      "Bitte beschreibe das Projekt in mindestens einem kurzen Satz.",
    );
    expect(calls.some((call) => call.path === "/ai/project")).toBe(false);
  });

  it("sends the text, the customer and the target date, and shows the draft to edit", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const area = await aiSection();
    await choose(user, await within(area).findByLabelText("Kunde (optional)"), "Kanzlei Berger");
    const target = addDays(today(), 45);
    await setDate(user, within(area).getByLabelText("Zieltermin (optional)"), target);
    const card = await askForDraft(user);
    expect(calls.find((call) => call.path === "/ai/project")?.body).toEqual({
      description: TEXT,
      customerId: ID(8),
      targetDate: target,
    });

    // The draft is the one form on the page now.
    expect(screen.getAllByRole("textbox", { name: "Name des Projekts" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Projekt anlegen" })).toHaveLength(1);
    expect(within(card).getByLabelText("Name des Projekts")).toHaveValue(
      "Umzug der Kanzlei Berger",
    );
    expect(within(card).getByRole("radio", { name: /Privat/ })).toBeChecked();
    expect(within(card).getByLabelText("Kunde")).toHaveAttribute("data-value", ID(8));
    expect(
      ["Spalte 1", "Spalte 2", "Spalte 3"].map(
        (name) => within(card).getByLabelText<HTMLInputElement>(name).value,
      ),
    ).toEqual(["Offen", "In Arbeit", "Erledigt"]);
    expect(within(card).getByLabelText("Titel der Aufgabe 1")).toHaveValue("Bestand aufnehmen");
    // A task lies in an open column, never in the one for what is done.
    const column = within(card).getByLabelText("Spalte der Aufgabe 2");
    expect(await offered(user, column)).toEqual(["Offen", "In Arbeit"]);
    expect(column).toHaveAttribute("data-value", "1");
    // "In drei Tagen" is a date the user can change.
    expect(within(card).getByLabelText("Fällig am, Aufgabe 1")).toHaveAttribute(
      "data-value",
      addDays(today(), 3),
    );
    expect(within(card).getByLabelText("Fällig am, Aufgabe 2")).toHaveAttribute("data-value", "");
    expect(within(card).getByText("Beschreibung und 2 Unteraufgaben")).toBeInTheDocument();
    expect(within(card).getByLabelText("Unteraufgaben der Aufgabe 1")).toHaveValue(
      "Arbeitsplätze zählen\nNetzwerkplan holen",
    );
    expect(within(card).getByLabelText("Titel des Meilensteins 1")).toHaveValue("Umzugstag");
    expect(within(card).getByLabelText("Termin des Meilensteins 1")).toHaveAttribute(
      "data-value",
      addDays(today(), 30),
    );
    expect(
      within(card).getByText(
        "Angelegt wird das Projekt „Umzug der Kanzlei Berger“ mit 3 Spalten, 2 Aufgaben und 1 Meilenstein.",
      ),
    ).toBeVisible();
    // Nothing was created by the AI itself.
    expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(false);
  });

  it("creates the project as the user left the draft, and opens it", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const card = await askForDraft(user);
    const name = within(card).getByLabelText("Name des Projekts");
    await user.clear(name);
    await user.type(name, "Umzug Berger");
    await user.click(within(card).getByRole("radio", { name: /^Team/ }));
    const first = within(card).getByLabelText("Spalte 1");
    await user.clear(first);
    await user.type(first, "Geplant");
    // The second task is left out, the first moves and gets one more checklist item.
    await user.click(within(card).getByRole("checkbox", { name: "Aufgabe 2 anlegen" }));
    await choose(user, within(card).getByLabelText("Spalte der Aufgabe 1"), "In Arbeit");
    fireEvent.change(within(card).getByLabelText("Unteraufgaben der Aufgabe 1"), {
      target: { value: "Arbeitsplätze zählen\n- Netzwerkplan holen\n\nDrucker listen" },
    });
    await setDate(user, within(card).getByLabelText("Termin des Meilensteins 1"), "2027-01-20");
    expect(
      within(card).getByText(
        "Angelegt wird das Projekt „Umzug Berger“ mit 3 Spalten, 1 Aufgabe und 1 Meilenstein.",
      ),
    ).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Projekt anlegen" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Umzug Berger" }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/ai/project/apply")?.body).toEqual({
      name: "Umzug Berger",
      visibility: "TEAM",
      customerId: null,
      columns: ["Geplant", "In Arbeit", "Erledigt"],
      tasks: [
        {
          title: "Bestand aufnehmen",
          description: "Geräte und Leitungen erfassen.",
          column: 1,
          due: addDays(today(), 3),
          subtasks: ["Arbeitsplätze zählen", "Netzwerkplan holen", "Drucker listen"],
          milestone: false,
        },
        {
          title: "Umzugstag",
          description: "",
          column: 0,
          due: "2027-01-20",
          subtasks: [],
          milestone: true,
        },
      ],
    });
  });

  it("says what is missing instead of creating a project without a name or a column name", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const card = await askForDraft(user);
    await user.clear(within(card).getByLabelText("Name des Projekts"));
    const submit = within(card).getByRole("button", { name: "Projekt anlegen" });
    expect(submit).toHaveAccessibleDescription("Das Projekt braucht einen Namen.");
    expect(submit).toHaveAttribute("aria-disabled", "true");
    await user.click(submit);
    await user.type(within(card).getByLabelText("Name des Projekts"), "Umzug");
    await user.clear(within(card).getByLabelText("Spalte 2"));
    expect(submit).toHaveAccessibleDescription("Jede Spalte braucht einen Namen.");
    await user.click(submit);
    expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(false);
    // The task of the column without a name can still be told apart.
    expect(await offered(user, within(card).getByLabelText("Spalte der Aufgabe 1"))).toEqual([
      "Offen",
      "Spalte 2",
    ]);
  });

  it("puts the draft away with „Verwerfen“: the usual form is back, nothing was created", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    await user.type(await screen.findByLabelText("Name des Projekts"), "Von Hand");
    const card = await askForDraft(user);
    await user.click(within(card).getByRole("button", { name: "Verwerfen" }));
    expect(screen.queryByRole("region", { name: "Entwurf der KI" })).not.toBeInTheDocument();
    // What was typed before is still there.
    expect(screen.getByLabelText("Name des Projekts")).toHaveValue("Von Hand");
    expect(screen.getByRole("button", { name: "Entwurf erzeugen" })).toHaveFocus();
    expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(false);
  });

  it("says why a call failed and tries again; says why creating failed and keeps the draft", async () => {
    const user = userEvent.setup();
    const answers = [
      { status: 429, body: { statusCode: 429, code: "AI_RATE_LIMITED", message: "slow down" } },
      { text: streamed() },
    ];
    const { calls } = draftApi({
      draft: () => answers.shift() ?? { text: streamed() },
      apply: () => ({
        status: 400,
        body: { statusCode: 400, code: "CUSTOMER_ARCHIVED", message: "archived" },
      }),
    });
    renderApp("/projects/new");
    const area = await aiSection();
    await user.type(within(area).getByLabelText("Worum geht es?"), TEXT);
    await user.click(within(area).getByRole("button", { name: "Entwurf erzeugen" }));
    expect(await within(await draftCard()).findByRole("alert")).toBeVisible();
    await user.click(
      within(await draftCard()).getByRole("button", { name: "Noch einmal versuchen" }),
    );
    const card = await draftCard();
    await within(card).findByLabelText("Titel der Aufgabe 1");
    expect(calls.filter((call) => call.path === "/ai/project")).toHaveLength(2);

    await user.click(within(card).getByRole("button", { name: "Projekt anlegen" }));
    expect(await within(card).findByRole("alert")).toBeVisible();
    expect(within(card).getByLabelText("Titel der Aufgabe 1")).toHaveValue("Bestand aufnehmen");
  });
});

describe("what the review of phase 7 found in the draft", () => {
  it("keeps an open draft when the AI is switched off meanwhile: it can still be created", async () => {
    const user = userEvent.setup();
    const api = draftApi();
    const { queryClient } = renderApp("/projects/new");
    const card = await askForDraft(user);
    // An admin switches the AI off; the page learns of it (as on coming back to the window).
    api.setStatus({ available: false, blockedBy: "OFF" });
    await queryClient.invalidateQueries({ queryKey: ["ai", "status"] });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Entwurf erzeugen" })).not.toBeInTheDocument();
    });
    // The draft is the user's own text by now.
    expect(within(card).getByLabelText("Titel der Aufgabe 1")).toHaveValue("Bestand aufnehmen");
    expect(screen.getAllByRole("button", { name: "Projekt anlegen" })).toHaveLength(1);
    await user.click(within(card).getByRole("button", { name: "Verwerfen" }));
    // Without a draft the usual form is back, and no AI is offered any more.
    expect(await screen.findByRole("textbox", { name: "Name des Projekts" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Mit KI entwerfen" })).not.toBeInTheDocument();
  });

  it("takes a date from the calendar only, so the server never gets one it would refuse (V10)", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const card = await askForDraft(user);
    // No date can be typed, so none can be mistyped (a year with two digits, say): the fields
    // for the dates are buttons that open the calendar.
    const due = within(card).getByLabelText("Fällig am, Aufgabe 1");
    const milestone = within(card).getByLabelText("Termin des Meilensteins 1");
    expect(due.tagName).toBe("BUTTON");
    expect(milestone.tagName).toBe("BUTTON");
    expect(card.querySelector('input[type="date"]')).toBeNull();

    await setDate(user, due, "2027-03-01");
    await setDate(user, milestone, "2027-01-15");
    expect(due).toHaveTextContent("Mo., 1. März 2027");
    expect(due).toBeValid();
    expect(milestone).toBeValid();
    const submit = within(card).getByRole("button", { name: "Projekt anlegen" });
    expect(submit).not.toHaveAttribute("aria-disabled", "true");
    await user.click(submit);
    const sent = JSON.stringify(calls.find((call) => call.path === "/ai/project/apply")?.body);
    expect(sent).toContain("2027-03-01");
    expect(sent).toContain("2027-01-15");
  });

  it("offers no target date in the past: earlier days are switched off (V10)", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const area = await aiSection();
    await user.type(within(area).getByLabelText("Worum geht es?"), TEXT);
    const target = within(area).getByLabelText("Zieltermin (optional)");
    await user.click(target);
    const popup = screen.getByRole("dialog");
    const days = [...popup.querySelectorAll<HTMLButtonElement>("[data-date]")];
    expect(days.length).toBe(42);
    for (const day of days) {
      expect(day.disabled).toBe((day.dataset["date"] ?? "") < today());
    }
    // The keyboard starts on today and does not go back beyond it.
    expect(document.activeElement).toHaveAttribute("data-date", today());
    await user.keyboard("{ArrowLeft}{ArrowUp}{PageUp}");
    expect(document.activeElement).toHaveAttribute("data-date", today());
    await user.keyboard("{Enter}");
    expect(target).toHaveAttribute("data-value", today());
    expect(target).toBeValid();
    await user.click(within(area).getByRole("button", { name: "Entwurf erzeugen" }));
    await draftCard();
    expect(calls.filter((call) => call.path === "/ai/project")).toHaveLength(1);
  });

  it("says so when a task has more checklist items, or longer ones, than a task takes", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const card = await askForDraft(user);
    const items = within(card).getByLabelText("Unteraufgaben der Aufgabe 1");
    const submit = within(card).getByRole("button", { name: "Projekt anlegen" });
    fireEvent.change(items, {
      target: { value: Array.from({ length: 35 }, (_, index) => `Punkt ${index}`).join("\n") },
    });
    expect(within(card).getByText("Beschreibung und 35 Unteraufgaben")).toBeInTheDocument();
    expect(submit).toHaveAccessibleDescription(
      "Die Aufgabe 1 hat 35 Unteraufgaben. Eine Aufgabe nimmt höchstens 30.",
    );
    expect(submit).toHaveAttribute("aria-disabled", "true");
    await user.click(submit);
    fireEvent.change(items, { target: { value: `kurz\n${"y".repeat(301)}` } });
    expect(submit).toHaveAccessibleDescription(
      "Eine Unteraufgabe der Aufgabe 1 ist länger als 300 Zeichen.",
    );
    await user.click(submit);
    expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(false);
    // Thirty of 300 characters each are fine, and they are sent as they stand.
    fireEvent.change(items, {
      target: { value: Array.from({ length: 30 }, () => "z".repeat(300)).join("\n") },
    });
    await user.click(submit);
    await waitFor(() => {
      expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(true);
    });
    const body = calls.find((call) => call.path === "/ai/project/apply")?.body as {
      tasks: { subtasks: string[] }[];
    };
    expect(body.tasks[0]?.subtasks).toHaveLength(30);
    expect(body.tasks[0]?.subtasks[29]).toBe("z".repeat(300));
  });
});

describe("a project draft while it is written", () => {
  it("shows name, columns, tasks and milestones as far as they are there", () => {
    const written =
      '{"name":"Umzug","spalten":["Offen","In Arbeit"],"aufgaben":[{"titel":"Bestand","beschreibung":"x","spalte":"Offen","faelligInTagen":3,"unteraufgaben":[]},{"titel":"Anschl';
    expect(arrivedProject(written)).toEqual({
      name: "Umzug",
      spalten: ["Offen", "In Arbeit"],
      aufgaben: [
        { titel: "Bestand", spalte: "Offen", faelligInTagen: 3 },
        { titel: "Anschl", spalte: "", faelligInTagen: null },
      ],
      meilensteine: [],
    });
  });

  it("waits with a date until the field after it has begun: the number may still grow", () => {
    const start = '{"aufgaben":[{"titel":"A","beschreibung":"","spalte":"Offen","faelligInTagen":3';
    expect(arrivedProject(start).aufgaben[0]?.faelligInTagen).toBeNull();
    expect(arrivedProject(`${start}0,"unteraufgaben":[`).aufgaben[0]?.faelligInTagen).toBe(30);
  });

  it("names milestones by their title and reads nothing out of text that is no draft", () => {
    expect(
      arrivedProject('{"meilensteine":[{"titel":"Umzugstag","faelligInTagen":30},{"titel":""')
        .meilensteine,
    ).toEqual(["Umzugstag"]);
    const empty = { name: "", spalten: [], aufgaben: [], meilensteine: [] };
    expect(arrivedProject("")).toEqual(empty);
    expect(arrivedProject("[1, 2]")).toEqual(empty);
    expect(arrivedProject('{"name":7,"spalten":"x","aufgaben":[3,"y"]}')).toEqual(empty);
  });
});

describe("Nachschärfen at the draft of a project (K9)", () => {
  it("asks again with the same description and the draft, and the focus stays at the draft", async () => {
    const user = userEvent.setup();
    const { calls } = draftApi();
    renderApp("/projects/new");
    const card = await askForDraft(user);
    await user.click(within(card).getByRole("button", { name: "Nachschärfen" }));
    await user.type(
      within(card).getByRole("textbox", { name: "Was soll anders werden?" }),
      "Weniger Meilensteine",
    );
    await user.click(within(card).getByRole("button", { name: "Wunsch senden" }));
    expect(calls.filter((call) => call.path === "/ai/project").at(-1)?.body).toEqual({
      description: TEXT,
      customerId: null,
      targetDate: null,
      refine: { wish: "Weniger Meilensteine", previous: DRAFT },
    });
    const again = await draftCard();
    await within(again).findByText(
      "Der Entwurf ist fertig. Bearbeite ihn und lege das Projekt an.",
    );
    expect(again).toHaveFocus();
    expect(calls.some((call) => call.path === "/ai/project/apply")).toBe(false);
  });
});
