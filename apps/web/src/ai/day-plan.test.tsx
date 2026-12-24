import type { AiDayPlan, AiStatus, CurrentUser, MyDayInfo, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { arrivedDayPlan, arrivedGreeting } from "./day-plan-arrived";

// "Tagesplan" on the page "Mein Tag" (K4, K5, K8). Which tasks the model gets, the gate and
// the takeover itself are tested in apps/api/test/ai-day-plan.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const row = (id: string, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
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
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  projectName: "Kunden-Onboarding",
  role: "OWNER",
  ...extra,
});
const router = row(ID(1), "Router tauschen", { dueDate: "2020-01-02" });
const offer = row(ID(2), "Angebot schreiben", { projectName: "Meine Aufgaben" });
const invoice = row(ID(3), "Rechnung prüfen");
const onList = row(ID(4), "Steht schon da");
const GREETING = "Guten Morgen. Zwei Aufgaben sind überfällig, im Eingang liegt eine.";
const PLAN: AiDayPlan = {
  greeting: GREETING,
  entries: [
    { task: offer, reason: "Der Kunde wartet seit gestern." },
    { task: router, reason: "Ist überfällig." },
    { task: invoice, reason: "" },
  ],
};
const lines = (...events: object[]) => events.map((event) => `${JSON.stringify(event)}\n`).join("");
/** The answer of the server as it is streamed: the tasks, two pieces, the checked plan. */
const streamed = (result: AiDayPlan = PLAN) => {
  const text = JSON.stringify({
    begruessung: result.greeting,
    reihenfolge: result.entries.map((entry, index) => ({
      aufgabe: index + 1,
      begruendung: entry.reason,
    })),
  });
  return lines(
    { type: "context", context: { tasks: result.entries.map((entry) => entry.task) } },
    { type: "delta", text: text.slice(0, 30) },
    { type: "delta", text: text.slice(30) },
    { type: "result", result, remainingToday: 29 },
  );
};

function planApi(
  options: {
    status?: Partial<AiStatus>;
    plan?: (call: MockCall) => { status?: number; body?: unknown; text?: string };
    apply?: (call: MockCall) => { status?: number; body?: unknown };
    me?: CurrentUser;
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
  let info: MyDayInfo = { day: "2026-11-27", tasks: [onList], suggestions: [], schedule: [] };
  return mockApi({
    ...(options.me ? { me: options.me } : {}),
    handler: (call) => {
      if (call.path === "/ai/day-plan" && call.method === "POST") {
        return options.plan ? options.plan(call) : { text: streamed() };
      }
      if (call.path === "/my-day/plan" && call.method === "PUT") {
        if (options.apply) return options.apply(call);
        const { taskIds } = call.body as { taskIds: string[] };
        const all = [router, offer, invoice];
        info = {
          ...info,
          tasks: [...taskIds.flatMap((id) => all.find((task) => task.id === id) ?? []), onList],
        };
        return { body: info };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === "/my-day") return { body: info };
      if (call.path.startsWith("/ai/status")) return { body: status };
      return undefined;
    },
  });
}

const planArea = () => screen.findByRole("region", { name: "Tagesplan der KI" });
const startButton = () => screen.findByRole("button", { name: "Tagesplan vorschlagen" });
const suggestion = () => screen.findByRole("region", { name: "Vorschlag der KI für heute" });
/** The titles on today's list, first to last; a row names its project after the title. */
const todayTitles = () =>
  within(screen.getByRole("region", { name: "Heute" }))
    .getAllByRole("listitem")
    .map((item) =>
      within(item)
        .getByRole("link")
        .textContent.replace(/(Kunden-Onboarding|Meine Aufgaben)$/, ""),
    );

describe("Tagesplan on Mein Tag (K4, K5, K8)", () => {
  it("shows no AI at all while it is off (spec 6.2)", async () => {
    const { calls } = planApi({ status: { available: false, blockedBy: "OFF" } });
    renderApp("/my-day");
    await screen.findByRole("region", { name: "Heute" });
    await waitFor(() => {
      expect(calls.map((call) => call.path)).toContain("/ai/status");
    });
    expect(screen.queryByRole("region", { name: "Tagesplan der KI" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tagesplan vorschlagen" })).not.toBeInTheDocument();
  });

  it("says at the button that text goes to Anthropic", async () => {
    planApi();
    renderApp("/my-day");
    const button = await startButton();
    expect(button).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    // The sentence stands below the heading "Vorschläge", next to what the group holds.
    const group = screen.getByRole("region", { name: "Vorschläge" });
    expect(within(group).getByText("Sendet den Text an Anthropic.")).toBeVisible();
    expect(within(group).getByText(/Fälliges, Überfälliges und was/)).toBeVisible();
    // The button stands at the end of that heading (V34).
    expect(group).toContainElement(button);
  });

  it("has a section of its own with its own number; no „Vorschläge 0“ above it (V55)", async () => {
    const user = userEvent.setup();
    planApi();
    renderApp("/my-day");
    // Without suggestions and with the plan closed: "Vorschläge" keeps the button.
    const before = await screen.findByRole("region", { name: "Vorschläge" });
    expect(within(before).getByRole("button", { name: "Tagesplan vorschlagen" })).toBeVisible();
    await user.click(await startButton());
    await within(await suggestion()).findByText(
      "Der Vorschlag ist fertig. Wähle, was du übernimmst.",
    );
    const plan = screen.getByRole("region", { name: "Tagesplan" });
    expect(within(plan).getByText("3 Aufgaben")).toBeInTheDocument();
    expect(within(plan).getByRole("region", { name: "Vorschlag der KI für heute" })).toBeVisible();
    // The list of suggestions is empty: its section is not shown while the plan is open.
    expect(screen.queryByRole("region", { name: "Vorschläge" })).not.toBeInTheDocument();
    // No heading shows a number that its content contradicts.
    expect(screen.queryByText("Vorschläge")).not.toBeInTheDocument();
  });

  it("says why there is no button when the budget or today's calls are used up", async () => {
    planApi({ status: { available: false, blockedBy: "DAILY_LIMIT", remainingToday: 0 } });
    renderApp("/my-day");
    const area = await planArea();
    expect(
      within(area).getByText(
        "Du hast deine KI-Aufrufe für heute verbraucht. Morgen geht es weiter.",
      ),
    ).toBeVisible();
    expect(within(area).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the plan with place, project and reason, and changes nothing by itself", async () => {
    const user = userEvent.setup();
    const { calls } = planApi();
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await within(card).findByText("Der Vorschlag ist fertig. Wähle, was du übernimmst.");
    const boxes = within(card).getAllByRole("checkbox");
    expect(boxes.map((box) => box.getAttribute("aria-labelledby"))).toHaveLength(3);
    expect(boxes[0]).toHaveAccessibleName("1. Angebot schreiben");
    expect(boxes[0]).toHaveAccessibleDescription("Der Kunde wartet seit gestern.");
    expect(boxes[1]).toHaveAccessibleName("2. Router tauschen");
    // A task the AI gave no reason for has none: no empty description either.
    expect(boxes[2]).toHaveAccessibleName("3. Rechnung prüfen");
    expect(boxes[2]).not.toHaveAccessibleDescription();
    for (const box of boxes) expect(box).toBeChecked();
    const items = within(card).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Meine Aufgaben");
    // Overdue in words, not only in colour.
    expect(items[1]).toHaveTextContent(/Kunden-Onboarding · .*überfällig/i);
    expect(
      within(card).getByText(
        "3 Aufgaben kommen in dieser Reihenfolge an den Anfang von „Mein Tag“. Was schon auf der Liste steht, bleibt dahinter.",
      ),
    ).toBeVisible();
    // Nothing was sent but the question itself.
    expect(calls.filter((call) => call.method !== "GET").map((call) => call.path)).toEqual([
      "/ai/day-plan",
    ]);
    expect(todayTitles()).toEqual(["Steht schon da"]);
  });

  it("takes over what is chosen, in the order of the plan, and gives the focus back", async () => {
    const user = userEvent.setup();
    const { calls } = planApi();
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await user.click(await within(card).findByRole("checkbox", { name: "2. Router tauschen" }));
    expect(
      within(card).getByText(
        "2 Aufgaben kommen in dieser Reihenfolge an den Anfang von „Mein Tag“. Was schon auf der Liste steht, bleibt dahinter.",
      ),
    ).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Übernehmen" }));

    await waitFor(() => {
      expect(todayTitles()).toEqual(["Angebot schreiben", "Rechnung prüfen", "Steht schon da"]);
    });
    expect(calls.find((call) => call.path === "/my-day/plan")?.body).toEqual({
      taskIds: [offer.id, invoice.id],
    });
    expect(screen.queryByRole("region", { name: "Vorschlag der KI für heute" })).toBeNull();
    expect(await screen.findByText("Der Tagesplan wurde übernommen.")).toBeVisible();
    expect(await startButton()).toHaveFocus();
  });

  it("takes nothing over while nothing is chosen", async () => {
    const user = userEvent.setup();
    const { calls } = planApi({
      plan: () => ({ text: streamed({ greeting: "", entries: [PLAN.entries[0]!] }) }),
    });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await user.click(await within(card).findByRole("checkbox", { name: "1. Angebot schreiben" }));
    expect(within(card).getByText("Nichts ist ausgewählt.")).toBeVisible();
    const apply = within(card).getByRole("button", { name: "Übernehmen" });
    expect(apply).toHaveAttribute("aria-disabled", "true");
    await user.click(apply);
    expect(calls.some((call) => call.path === "/my-day/plan")).toBe(false);
    // One task: the sentence in the singular.
    await user.click(within(card).getByRole("checkbox", { name: "1. Angebot schreiben" }));
    expect(
      within(card).getByText(
        "1 Aufgabe kommt an den Anfang von „Mein Tag“. Was schon auf der Liste steht, bleibt dahinter.",
      ),
    ).toBeVisible();
  });

  it("puts the plan away with „Verwerfen“, and nothing has changed", async () => {
    const user = userEvent.setup();
    const { calls } = planApi();
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await user.click(await within(card).findByRole("button", { name: "Verwerfen" }));
    expect(screen.queryByRole("region", { name: "Vorschlag der KI für heute" })).toBeNull();
    expect(calls.some((call) => call.path === "/my-day/plan")).toBe(false);
    expect(screen.queryByText("Der Tagesplan wurde übernommen.")).not.toBeInTheDocument();
    expect(await startButton()).toHaveFocus();
  });

  it("says so when the AI proposes nothing", async () => {
    const user = userEvent.setup();
    planApi({ plan: () => ({ text: streamed({ greeting: "", entries: [] }) }) });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    expect(
      await within(card).findAllByText("Die KI schlägt für heute keine Aufgabe vor."),
    ).not.toHaveLength(0);
    expect(within(card).queryByRole("button", { name: "Übernehmen" })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("region", { name: "Vorschlag der KI für heute" })).toBeNull();
  });

  it("says why a call failed, and tries again on request", async () => {
    const user = userEvent.setup();
    const answers = [
      { status: 409, body: { statusCode: 409, code: "AI_NOTHING_TO_PLAN", message: "none" } },
      { text: lines({ type: "delta", text: "{" }, { type: "error", code: "AI_INVALID_ANSWER" }) },
      { text: streamed() },
    ];
    const { calls } = planApi({ plan: () => answers.shift() ?? { text: streamed() } });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    expect(
      await within(card).findByText(
        "Es gibt keine offenen Aufgaben, aus denen ein Tagesplan entstehen könnte.",
      ),
    ).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Noch einmal versuchen" }));
    // The second answer breaks off in the middle: an error too, with its own words.
    expect(await within(await suggestion()).findByRole("alert")).not.toHaveTextContent(
      "Es gibt keine offenen Aufgaben",
    );
    await user.click(
      within(await suggestion()).getByRole("button", { name: "Noch einmal versuchen" }),
    );
    expect(
      await within(await suggestion()).findByRole("checkbox", { name: "1. Angebot schreiben" }),
    ).toBeChecked();
    expect(calls.filter((call) => call.path === "/ai/day-plan")).toHaveLength(3);
  });

  it("keeps the plan when taking it over fails, and says why", async () => {
    const user = userEvent.setup();
    planApi({
      apply: () => ({
        status: 400,
        body: { statusCode: 400, code: "MY_DAY_FULL", message: "full" },
      }),
    });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await user.click(await within(card).findByRole("button", { name: "Übernehmen" }));
    expect(await within(card).findByRole("alert")).toBeVisible();
    expect(within(card).getAllByRole("checkbox")).toHaveLength(3);
    expect(todayTitles()).toEqual(["Steht schon da"]);
  });
});

describe("the greeting of the day plan (K17)", () => {
  it("stands above the plan in a speech bubble, at once without effects, and is read out once", async () => {
    const user = userEvent.setup();
    planApi({ me: { ...TEST_USER, effectsEnabled: false } });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await within(card).findByText("Der Vorschlag ist fertig. Wähle, was du übernimmst.");
    const bubble = card.querySelector<HTMLElement>("[data-speech-bubble]");
    if (!bubble) throw new Error("no speech bubble");
    // Once for screen readers; the drawn text is hidden from them.
    expect(bubble.querySelector("p.sr-only")?.textContent).toBe(GREETING);
    expect(bubble.querySelectorAll("p:not([aria-hidden])")).toHaveLength(1);
    const drawn = bubble.querySelector<HTMLElement>('p[aria-hidden="true"]');
    expect(drawn?.textContent).toBe(GREETING);
    expect(drawn?.querySelector(".invisible")?.textContent).toBe("");
    // Above the plan.
    const legend = within(card).getByText("Aufgaben für heute, in dieser Reihenfolge");
    expect(bubble.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("builds up character by character with effects, in its final size from the start", async () => {
    const user = userEvent.setup();
    planApi({ me: { ...TEST_USER, effectsEnabled: true } });
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    const bubble = await waitFor(() => {
      const found = card.querySelector<HTMLElement>("[data-speech-bubble]");
      if (!found) throw new Error("no speech bubble yet");
      return found;
    });
    const rest = () => bubble.querySelector(".invisible")?.textContent ?? "";
    // The whole text takes its room at once; what is not written yet is only unseen.
    expect(bubble.querySelector('p[aria-hidden="true"]')?.textContent).toBe(GREETING);
    expect(rest().length).toBeGreaterThan(0);
    await waitFor(
      () => {
        expect(rest()).toBe("");
      },
      { timeout: 4000 },
    );
  });

  it("is there while the plan is written once it is complete, cut to three sentences", () => {
    expect(arrivedGreeting('{"begruessung":"Guten Mor')).toBeNull();
    expect(arrivedGreeting('{"begruessung":"Eins. Zwei. Drei. Vier.","reihenfolge":[{"aufga')).toBe(
      "Eins. Zwei. Drei.",
    );
  });
});

describe("a day plan while it is written", () => {
  const context = { tasks: [router, offer, invoice] };

  it("names the tasks by their number in the list that came first", () => {
    const written =
      '{"reihenfolge":[{"aufgabe":2,"begruendung":"Zuerst."},{"aufgabe":1,"begruendung":"Da';
    expect(arrivedDayPlan(written, context)).toEqual([
      { task: offer, reason: "Zuerst." },
      { task: router, reason: "Da" },
    ]);
  });

  it("waits with an entry until its reason has begun: the number may still grow", () => {
    expect(arrivedDayPlan('{"reihenfolge":[{"aufgabe":1', context)).toEqual([]);
    expect(arrivedDayPlan('{"reihenfolge":[{"aufgabe":1,"begruendung":"', context)).toEqual([
      { task: router, reason: "" },
    ]);
  });

  it("leaves out numbers that name no task, and repeats", () => {
    const written = JSON.stringify({
      reihenfolge: [
        { aufgabe: 3, begruendung: "a" },
        { aufgabe: 3, begruendung: "b" },
        { aufgabe: 0, begruendung: "c" },
        { aufgabe: 12, begruendung: "d" },
        { aufgabe: "1", begruendung: "e" },
        "Text",
      ],
    });
    expect(arrivedDayPlan(written, context)).toEqual([{ task: invoice, reason: "a" }]);
  });

  it("shows nothing without the list of tasks, or for text that is no plan", () => {
    const written = '{"reihenfolge":[{"aufgabe":1,"begruendung":"x"}]}';
    expect(arrivedDayPlan(written, undefined)).toEqual([]);
    expect(arrivedDayPlan(written, { tasks: "nichts" })).toEqual([]);
    expect(arrivedDayPlan("", context)).toEqual([]);
    expect(arrivedDayPlan("[1, 2]", context)).toEqual([]);
  });
});

describe("Nachschärfen at the day plan (K9)", () => {
  it("sends the plan back as the model knows it: the greeting, the titles and the reasons", async () => {
    const user = userEvent.setup();
    const { calls } = planApi();
    renderApp("/my-day");
    await user.click(await startButton());
    const card = await suggestion();
    await within(card).findByText("Der Vorschlag ist fertig. Wähle, was du übernimmst.");
    await user.click(within(card).getByRole("button", { name: "Nachschärfen" }));
    await user.click(within(card).getByRole("button", { name: "Kürzer" }));
    expect(calls.filter((call) => call.path === "/ai/day-plan").at(-1)?.body).toEqual({
      refine: {
        wish: "Kürzer",
        previous: {
          begruessung: GREETING,
          reihenfolge: [
            { titel: "Angebot schreiben", begruendung: "Der Kunde wartet seit gestern." },
            { titel: "Router tauschen", begruendung: "Ist überfällig." },
            { titel: "Rechnung prüfen", begruendung: "" },
          ],
        },
      },
    });
    await within(card).findByText("Der Vorschlag ist fertig. Wähle, was du übernimmst.");
    expect(calls.some((call) => call.path === "/my-day/plan")).toBe(false);
  });
});
