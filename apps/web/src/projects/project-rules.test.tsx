import type { ProjectDetails, ProjectRuleInfo, RuleTrigger } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { describeRule, describeTrigger, lastErrorText } from "@/automation/rule-text";
import { ANY_COLUMN, ANYBODY, triggerDraftOf, triggerOf } from "@/automation/trigger-draft";
import i18n from "@/i18n";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Rules in the settings of a project (E3): one sentence per rule, a switch in the row, the last
// fault below it; made and changed in a dialog with "Wenn" and up to three actions "Dann". The
// rules of running them: apps/api/test/rule-runs.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000005${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const project: ProjectDetails = {
  id: ID(1),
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
const urgent = { id: ID(3), name: "Dringend", color: "red" };
const columns = [
  { id: ID(4), name: "Offen", position: 0, done: false },
  { id: ID(5), name: "Erledigt", position: 1, done: true },
];
const upwards: ProjectRuleInfo = {
  id: ID(11),
  projectId: ID(1),
  name: "Dringend nach oben",
  trigger: { kind: "LABEL_ADDED", labelId: urgent.id },
  actions: [
    { kind: "SET_PRIORITY", priority: "HIGH" },
    { kind: "ASSIGN", userId: max.id },
  ],
  enabled: true,
  lastError: null,
};
const report: ProjectRuleInfo = {
  id: ID(12),
  projectId: ID(1),
  name: "Erledigt melden",
  trigger: { kind: "CHECKED_OFF" },
  actions: [{ kind: "COMMENT", body: "Erledigt." }],
  enabled: false,
  lastError: { kind: "COMMENT", reason: "NOT_ON_BOARD", at: "2026-12-18T10:00:00.000Z" },
};

function rulesApi(start: ProjectRuleInfo[], role: ProjectDetails["role"] = "OWNER") {
  let rules = start;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [{ ...project, role }] };
        if (call.path === `/projects/${project.id}`) return { body: { ...project, role } };
        if (call.path === `/projects/${project.id}/rules`) return { body: rules };
        if (call.path === `/projects/${project.id}/people`) return { body: [anna, max] };
        if (call.path === `/projects/${project.id}/board`) return { body: { columns, tasks: [] } };
        if (call.path === "/labels") return { body: [urgent] };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/rules`) {
        const body = call.body as Pick<ProjectRuleInfo, "name" | "trigger" | "actions">;
        rules = [
          ...rules,
          {
            id: ID(30 + rules.length),
            projectId: project.id,
            enabled: true,
            lastError: null,
            ...body,
          },
        ];
        return { status: 201, body: rules };
      }
      if (call.method === "PATCH" && call.path.startsWith("/rules/")) {
        rules = rules.map((rule) =>
          call.path.endsWith(rule.id) ? { ...rule, ...(call.body as object) } : rule,
        );
        return { body: rules };
      }
      if (call.method === "DELETE" && call.path.startsWith("/rules/")) {
        rules = rules.filter((rule) => !call.path.endsWith(rule.id));
        return { status: 204 };
      }
      return undefined;
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Regeln" }));

describe("a rule in words (E3)", () => {
  const t = i18n.getFixedT("de");
  const names = {
    person: (id: string) => (id === max.id ? max.name : null),
    label: (id: string) => (id === urgent.id ? urgent.name : null),
    column: (id: string) => (id === ID(5) ? "Erledigt" : null),
  };
  it("says each trigger, and what is gone", () => {
    const triggers: RuleTrigger[] = [
      { kind: "TASK_CREATED" },
      { kind: "LABEL_ADDED", labelId: urgent.id },
      { kind: "LABEL_ADDED", labelId: ID(99) },
      { kind: "ASSIGNED", userId: null },
      { kind: "ASSIGNED", userId: max.id },
      { kind: "ASSIGNED", userId: ID(99) },
      { kind: "MOVED_TO_COLUMN", columnId: ID(5) },
      { kind: "MOVED_TO_COLUMN", columnId: ID(99) },
      { kind: "CHECKED_OFF" },
      { kind: "PRIORITY_SET", priority: "HIGH" },
      { kind: "BEFORE_DATE", date: "DUE", days: 0 },
      { kind: "BEFORE_DATE", date: "DUE", days: 1 },
      { kind: "BEFORE_DATE", date: "DEADLINE", days: 7 },
      { kind: "UNCHANGED", days: 1, columnId: null },
      { kind: "UNCHANGED", days: 14, columnId: ID(5) },
      { kind: "WEEKLY", weekday: 1, columnId: null },
      { kind: "WEEKLY", weekday: 5, columnId: ID(99) },
    ];
    expect(triggers.map((trigger) => describeTrigger(t, trigger, names, "de"))).toEqual([
      "Wenn eine Aufgabe angelegt wird",
      "Wenn das Label „Dringend“ gesetzt wird",
      "Wenn ein gelöschtes Label gesetzt wird",
      "Wenn jemand zugewiesen wird",
      "Wenn Max Steiner zugewiesen wird",
      "Wenn eine Person ohne Zugriff zugewiesen wird",
      "Wenn eine Karte in „Erledigt“ kommt",
      "Wenn eine Karte in eine gelöschte Spalte kommt",
      "Wenn eine Aufgabe abgehakt wird",
      "Wenn die Priorität Hoch gesetzt wird",
      "Am Tag der Fälligkeit",
      "Einen Tag vor der Fälligkeit",
      "7 Tage vor dem harten Termin",
      "Wenn eine offene Aufgabe einen Tag unverändert ist",
      "Wenn eine offene Aufgabe in „Erledigt“ 14 Tage unverändert ist",
      "Jeden Montag für alle offenen Aufgaben",
      "Jeden Freitag für alle offenen Aufgaben in einer gelöschten Spalte",
    ]);
    expect(describeRule(t, upwards, names, "de")).toBe(
      "Wenn das Label „Dringend“ gesetzt wird: Priorität Hoch · Max Steiner zuweisen",
    );
  });

  it("says the last fault, of one action or of the whole rule", () => {
    const at = "2026-12-18T10:00:00.000Z";
    expect(
      lastErrorText(t, { kind: "MOVE_TO_COLUMN", reason: "COLUMN_GONE", at }, upwards.trigger),
    ).toBe("Zuletzt ging nicht alles. In Spalte legen: Die Spalte gibt es nicht mehr.");
    expect(lastErrorText(t, { kind: null, reason: "NO_RIGHT", at }, upwards.trigger)).toBe(
      "Zuletzt lief die Regel nicht. Wer die Änderung machte, darf im Projekt nicht bearbeiten.",
    );
    expect(lastErrorText(t, { kind: null, reason: "TOO_OFTEN", at }, upwards.trigger)).toBe(
      "Zuletzt lief die Regel nicht. Die Aufgabe hat in einer Minute zu viele Regeln ausgelöst.",
    );
    const weekly: RuleTrigger = { kind: "WEEKLY", weekday: 1, columnId: null };
    const resting: RuleTrigger = { kind: "UNCHANGED", days: 9, columnId: null };
    expect(lastErrorText(t, { kind: null, reason: "NO_RIGHT", at }, weekly)).toContain(
      "Wer sie zuletzt gespeichert hat, darf im Projekt nicht mehr bearbeiten.",
    );
    expect(lastErrorText(t, { kind: null, reason: "TOO_MANY", at }, resting)).toBe(
      "Die Regel nimmt höchstens 200 Aufgaben am Tag. Die übrigen kommen morgen dran.",
    );
    expect(lastErrorText(t, { kind: null, reason: "TOO_MANY", at }, weekly)).toContain(
      "diese Woche ausgelassen",
    );
  });

  it("turns a draft into a trigger and back", () => {
    expect(triggerOf({ kind: "ASSIGNED", value: ANYBODY })).toEqual({
      kind: "ASSIGNED",
      userId: null,
    });
    expect(triggerOf({ kind: "LABEL_ADDED", value: "" })).toBeNull();
    expect(triggerOf({ kind: "CHECKED_OFF", value: "" })).toEqual({ kind: "CHECKED_OFF" });
    // Days out of the limits, or none, are no trigger yet.
    for (const number of ["", "31", "1.5", "-1"]) {
      expect(triggerOf({ kind: "BEFORE_DATE", value: "DUE", number })).toBeNull();
    }
    expect(triggerOf({ kind: "UNCHANGED", value: ANY_COLUMN, number: "0" })).toBeNull();
    for (const trigger of [
      upwards.trigger,
      report.trigger,
      { kind: "ASSIGNED", userId: null },
      { kind: "ASSIGNED", userId: max.id },
      { kind: "MOVED_TO_COLUMN", columnId: ID(4) },
      { kind: "PRIORITY_SET", priority: "LOW" },
      { kind: "TASK_CREATED" },
      { kind: "BEFORE_DATE", date: "DEADLINE", days: 0 },
      { kind: "UNCHANGED", days: 30, columnId: null },
      { kind: "WEEKLY", weekday: 7, columnId: ID(4) },
    ] satisfies RuleTrigger[]) {
      expect(triggerOf(triggerDraftOf(trigger))).toEqual(trigger);
    }
  });
});

describe("rules in the settings of a project (E3)", () => {
  it("starts empty and makes a rule with a trigger and actions, saying what is missing", async () => {
    const user = userEvent.setup();
    const { calls } = rulesApi([]);
    renderApp(`/projects/${project.id}/settings`);
    const rules = await section();
    expect(await rules.findByRole("heading", { name: "Noch keine Regeln" })).toBeVisible();
    await user.click(rules.getByRole("button", { name: "Regel anlegen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Regel anlegen" }));
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Dringend nach oben");
    // "Label gesetzt" without a label says so, and the label gets the keyboard.
    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    expect(dialog.getByText("Der Auslöser braucht noch eine Angabe.")).toBeVisible();
    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "Label des Auslösers" })).toHaveFocus();
    });
    await choose(user, dialog.getByRole("combobox", { name: "Label des Auslösers" }), "Dringend");
    // The first action starts as "Priorität setzen", on "Hoch".
    await user.click(dialog.getByRole("button", { name: "Schritt hinzufügen" }));
    await choose(
      user,
      dialog.getByRole("combobox", { name: "Person für Schritt 2" }),
      "Max Steiner",
    );
    await user.click(dialog.getByRole("button", { name: "Schritt hinzufügen" }));
    // Three at most.
    expect(dialog.queryByRole("button", { name: "Schritt hinzufügen" })).toBeNull();
    expect(dialog.getByText("Höchstens 3 Schritte.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Schritt 3 entfernen" }));

    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      {
        name: "Dringend nach oben",
        trigger: { kind: "LABEL_ADDED", labelId: urgent.id },
        actions: [
          { kind: "SET_PRIORITY", priority: "HIGH" },
          { kind: "ASSIGN", userId: max.id },
        ],
      },
    ]);
    const row = within(rules.getByRole("list", { name: "Regeln" })).getByRole("listitem");
    expect(row).toHaveTextContent("Dringend nach oben");
    expect(row).toHaveTextContent(
      "Wenn das Label „Dringend“ gesetzt wird: Priorität Hoch · Max Steiner zuweisen",
    );
  });

  it("switches a rule in its row, shows its last fault, changes and deletes it", async () => {
    const user = userEvent.setup();
    const { calls } = rulesApi([upwards, report]);
    renderApp(`/projects/${project.id}/settings`);
    const rules = await section();
    expect(
      await rules.findByText(
        "Zuletzt ging nicht alles. Kommentar schreiben: Die Aufgabe steht nicht auf diesem Board.",
      ),
    ).toBeVisible();
    const off = rules.getByRole("switch", { name: "Regel „Erledigt melden“ an" });
    expect(off).toHaveAttribute("aria-checked", "false");
    await user.click(off);
    await waitFor(() => {
      expect(off).toHaveAttribute("aria-checked", "true");
    });
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
      { enabled: true },
    ]);

    await user.click(rules.getByRole("button", { name: "Menü für Dringend nach oben" }));
    await user.click(await screen.findByRole("menuitem", { name: "Bearbeiten" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "„Dringend nach oben“ bearbeiten" }),
    );
    expect(dialog.getByRole("combobox", { name: "Auslöser" })).toHaveTextContent("Label gesetzt");
    await choose(user, dialog.getByRole("combobox", { name: "Auslöser" }), "Person zugewiesen");
    // "Irgendjemand" is where a new trigger for people starts.
    expect(dialog.getByRole("combobox", { name: "Person des Auslösers" })).toHaveTextContent(
      "Irgendjemand",
    );
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        { enabled: true },
        {
          name: "Dringend nach oben",
          trigger: { kind: "ASSIGNED", userId: null },
          actions: upwards.actions,
        },
      ]);
    });
    expect(
      await rules.findByText("Wenn jemand zugewiesen wird: Priorität Hoch · Max Steiner zuweisen"),
    ).toBeVisible();

    await user.click(rules.getByRole("button", { name: "Menü für Erledigt melden" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const ask = await screen.findByRole("alertdialog", { name: "„Erledigt melden“ löschen?" });
    expect(ask).toHaveTextContent("Der Verlauf der Aufgaben behält, was die Regel getan hat.");
    await user.click(within(ask).getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(
        calls.some((call) => call.method === "DELETE" && call.path === `/rules/${report.id}`),
      ).toBe(true);
    });
  });

  it("makes a rule by time: before a date and every week (E6)", async () => {
    const user = userEvent.setup();
    const { calls } = rulesApi([]);
    renderApp(`/projects/${project.id}/settings`);
    const rules = await section();
    await user.click(await rules.findByRole("button", { name: "Regel anlegen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Regel anlegen" }));
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Vorwarnen");
    const trigger = dialog.getByRole("combobox", { name: "Auslöser" });
    await choose(user, trigger, "Vor dem Termin");
    expect(dialog.getByText(/einmal am Tag um 6 Uhr/)).toBeVisible();
    await choose(
      user,
      dialog.getByRole("combobox", { name: "Termin des Auslösers" }),
      "Harter Termin",
    );
    const days = dialog.getByRole("spinbutton", { name: "Tage davor (0 bis 30)" });
    await user.clear(days);
    await user.type(days, "40");
    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    expect(dialog.getByText("Gib bei den Tagen eine ganze Zahl von 0 bis 30 ein.")).toBeVisible();
    await user.clear(days);
    await user.type(days, "3");
    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    expect(await rules.findByText("3 Tage vor dem harten Termin: Priorität Hoch")).toBeVisible();

    await user.click(rules.getByRole("button", { name: "Menü für Vorwarnen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Bearbeiten" }));
    const edit = within(await screen.findByRole("dialog", { name: "„Vorwarnen“ bearbeiten" }));
    await choose(user, edit.getByRole("combobox", { name: "Auslöser" }), "Jede Woche");
    await choose(user, edit.getByRole("combobox", { name: "Wochentag des Auslösers" }), "Freitag");
    await user.click(edit.getByRole("button", { name: "Speichern" }));
    expect(
      await rules.findByText("Jeden Freitag für alle offenen Aufgaben: Priorität Hoch"),
    ).toBeVisible();
    const sent = calls.filter((call) => ["POST", "PATCH"].includes(call.method));
    expect(sent.map((call) => (call.body as { trigger: unknown }).trigger)).toEqual([
      { kind: "BEFORE_DATE", date: "DEADLINE", days: 3 },
      { kind: "WEEKLY", weekday: 5, columnId: null },
    ]);
  });

  it("shows readers the rules and whether they are on, without anything to change", async () => {
    rulesApi([upwards, report], "READ");
    renderApp(`/projects/${project.id}/settings`);
    const rules = await section();
    await rules.findByText(
      "Wenn das Label „Dringend“ gesetzt wird: Priorität Hoch · Max Steiner zuweisen",
    );
    expect(rules.getByText("Aus")).toBeVisible();
    expect(rules.queryByRole("button", { name: "Regel anlegen" })).toBeNull();
    expect(rules.queryByRole("switch")).toBeNull();
    expect(rules.queryByRole("button", { name: /^Menü für/ })).toBeNull();
  });
});
