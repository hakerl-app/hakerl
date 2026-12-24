import type { ProjectFieldInfo, TaskSummary } from "@hakerl/shared";
import i18next from "i18next";
import { describe, expect, it } from "vitest";

import {
  choicesOf,
  filterCount,
  filterInWords,
  groupTasks,
  isFiltering,
  matches,
  NONE,
  readFilter,
  readGrouping,
  type TaskFilter,
  usableGrouping,
  withChoice,
  withFieldCondition,
  withoutFilters,
} from "./filters";

// Wednesday 25 November 2026, 10:00 in Vienna.
const NOW = new Date("2026-11-25T09:00:00.000Z");
const ZONE = "Europe/Vienna";

const anna = { id: "anna", name: "Anna Kern", initials: "AK" };
const max = { id: "max", name: "Max Steiner", initials: "MS" };
const netz = { id: "netz", name: "Netzwerk", color: "blau" };
const order = { id: "order", name: "Bestellung", color: "bernstein" };
const huber = { id: "huber", name: "Huber GmbH", code: "HUB", status: "ACTIVE" as const };
const alpin = { id: "alpin", name: "Alpin AG", code: "ALP", status: "ACTIVE" as const };

const task = (title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: title,
  projectId: "p",
  columnId: "c",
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
  ...extra,
});
const tasks = [
  task("Firewall", { assignees: [anna], labels: [netz], dueDate: "2026-11-27", customer: huber }),
  task("Mitarbeiter", { assignees: [max], priority: "HIGH", dueDate: "2026-11-25" }),
  task("Akkus", {
    assignees: [anna, max],
    labels: [order],
    dueDate: "2026-11-23",
    customer: alpin,
  }),
  task("Angebot", { labels: [order, netz], dueDate: "2026-12-10", priority: "LOW" }),
  task("Notiz"),
  task("Fertig", { done: true, dueDate: "2026-11-20", assignees: [anna] }),
];
const all: TaskFilter = { person: null, label: null, priority: null, due: null, customer: null };
const titles = (filter: Partial<TaskFilter>) =>
  tasks.filter((entry) => matches(entry, { ...all, ...filter }, NOW, ZONE)).map((e) => e.title);

describe("filtering the tasks of a project (C3)", () => {
  it("lets everything through without a filter", () => {
    expect(titles({})).toHaveLength(tasks.length);
    expect(isFiltering(all)).toBe(false);
    expect(isFiltering({ ...all, due: "today" })).toBe(true);
  });

  it("filters by person, also 'nobody'", () => {
    expect(titles({ person: "anna" })).toEqual(["Firewall", "Akkus", "Fertig"]);
    expect(titles({ person: NONE })).toEqual(["Angebot", "Notiz"]);
  });

  it("filters by label, also 'no label'", () => {
    expect(titles({ label: "netz" })).toEqual(["Firewall", "Angebot"]);
    expect(titles({ label: NONE })).toEqual(["Mitarbeiter", "Notiz", "Fertig"]);
  });

  it("filters by priority", () => {
    expect(titles({ priority: "HIGH" })).toEqual(["Mitarbeiter"]);
    expect(titles({ priority: "NONE" })).toEqual(["Firewall", "Akkus", "Notiz", "Fertig"]);
  });

  it("filters by due date: overdue, today, within seven days, without a date", () => {
    expect(titles({ due: "overdue" })).toEqual(["Akkus"]);
    expect(titles({ due: "today" })).toEqual(["Mitarbeiter"]);
    // Today counts as part of the week; a done task is never due.
    expect(titles({ due: "week" })).toEqual(["Firewall", "Mitarbeiter"]);
    expect(titles({ due: NONE })).toEqual(["Notiz"]);
  });

  it("goes by the calendar of the user", () => {
    // 23:30 in Vienna on the 25th is already the 26th in Tokyo.
    const late = task("Spät", { dueDate: "2026-11-25", dueAt: "2026-11-25T22:30:00.000Z" });
    expect(matches(late, { ...all, due: "today" }, NOW, ZONE)).toBe(true);
    expect(matches(late, { ...all, due: "today" }, NOW, "Asia/Tokyo")).toBe(false);
  });

  it("counts a task as due today all day, also after its time has passed (review of phase 5)", () => {
    // Due today at 08:00 Vienna; now is later on the same day there.
    const early = task("Früh", { dueDate: "2026-11-25", dueAt: "2026-11-25T07:00:00.000Z" });
    const at = new Date("2026-11-25T14:00:00.000Z");
    const due = (filter: TaskFilter["due"]) => matches(early, { ...all, due: filter }, at, ZONE);
    // Overdue by the hour, and still a task of today and of this week: the fixed view "Heute"
    // lists it too.
    expect(due("overdue")).toBe(true);
    expect(due("today")).toBe(true);
    expect(due("week")).toBe(true);
    expect(due(NONE)).toBe(false);
    // In the grouped list it stands once, under "overdue".
    expect(groupTasks([early], "due", at, ZONE).map((group) => group.key)).toEqual(["overdue"]);
    // Overdue since yesterday is not a task of today.
    const old = task("Gestern", { dueDate: "2026-11-24", dueAt: "2026-11-24T07:00:00.000Z" });
    expect(matches(old, { ...all, due: "today" }, at, ZONE)).toBe(false);
    expect(matches(old, { ...all, due: "week" }, at, ZONE)).toBe(false);
  });

  it("filters by customer, also 'no customer'", () => {
    expect(titles({ customer: "huber" })).toEqual(["Firewall"]);
    expect(titles({ customer: NONE })).toEqual(["Mitarbeiter", "Angebot", "Notiz", "Fertig"]);
  });

  it("wants every part of the filter to fit", () => {
    expect(titles({ person: "anna", label: "order" })).toEqual(["Akkus"]);
    expect(titles({ person: "max", due: "overdue", customer: "alpin" })).toEqual(["Akkus"]);
    expect(titles({ person: "max", label: "netz" })).toEqual([]);
  });

  it("offers the people, labels and customers that occur, by name", () => {
    const choices = choicesOf(tasks);
    expect(choices.people.map((entry) => entry.name)).toEqual(["Anna Kern", "Max Steiner"]);
    expect(choices.labels.map((entry) => entry.name)).toEqual(["Bestellung", "Netzwerk"]);
    expect(choices.customers.map((entry) => entry.name)).toEqual(["Alpin AG", "Huber GmbH"]);
  });
});

describe("the choice lives in the address (C3)", () => {
  it("reads filters and grouping, and ignores what it does not know", () => {
    const params = new URLSearchParams(
      "person=anna&label=none&prio=HIGH&faellig=week&kunde=huber&gruppe=due&ansicht=liste",
    );
    expect(readFilter(params)).toEqual({
      person: "anna",
      label: NONE,
      priority: "HIGH",
      due: "week",
      customer: "huber",
    });
    expect(readGrouping(params)).toBe("due");
    const odd = new URLSearchParams("prio=SEHR&faellig=bald&gruppe=farbe");
    expect(readFilter(odd)).toEqual(all);
    expect(readGrouping(odd)).toBe("column");
  });

  it("changes one choice and leaves the rest of the address alone", () => {
    const params = new URLSearchParams("ansicht=liste&person=anna");
    expect(withChoice(params, "due", "today").toString()).toBe(
      "ansicht=liste&person=anna&faellig=today",
    );
    expect(withChoice(params, "person", null).toString()).toBe("ansicht=liste");
    expect(withChoice(params, "group", "person").toString()).toBe(
      "ansicht=liste&person=anna&gruppe=person",
    );
    // The usual grouping needs no parameter.
    expect(withChoice(new URLSearchParams("gruppe=person"), "group", "column").toString()).toBe("");
    expect(
      withoutFilters(
        new URLSearchParams("ansicht=liste&person=anna&prio=LOW&gruppe=due"),
      ).toString(),
    ).toBe("ansicht=liste&gruppe=due");
  });
});

describe("grouping the list (C3)", () => {
  const sections = (grouping: Parameters<typeof groupTasks>[1]) =>
    groupTasks(tasks, grouping, NOW, ZONE).map(
      (group) =>
        `${group.name ?? group.key}: ${group.tasks.map((entry) => entry.title).join(", ")}`,
    );

  it("groups by person: a task with two people stands in both sections, 'nobody' last", () => {
    expect(sections("person")).toEqual([
      "Anna Kern: Firewall, Akkus, Fertig",
      "Max Steiner: Mitarbeiter, Akkus",
      "none: Angebot, Notiz",
    ]);
  });

  it("groups by label", () => {
    expect(sections("label")).toEqual([
      "Bestellung: Akkus, Angebot",
      "Netzwerk: Firewall, Angebot",
      "none: Mitarbeiter, Notiz, Fertig",
    ]);
  });

  it("groups by priority, the highest first", () => {
    expect(sections("priority")).toEqual([
      "HIGH: Mitarbeiter",
      "LOW: Angebot",
      "NONE: Firewall, Akkus, Notiz, Fertig",
    ]);
  });

  it("groups by due date: overdue, today, this week, later, without a date, done", () => {
    expect(sections("due")).toEqual([
      "overdue: Akkus",
      "today: Mitarbeiter",
      "week: Firewall",
      "later: Angebot",
      "none: Notiz",
      "done: Fertig",
    ]);
  });

  it("puts what is done under 'done', also without a date", () => {
    const groups = groupTasks(
      [task("Offen ohne Datum"), task("Fertig ohne Datum", { done: true })],
      "due",
      NOW,
      ZONE,
    );
    expect(groups.map((group) => [group.key, group.tasks.map((entry) => entry.title)])).toEqual([
      [NONE, ["Offen ohne Datum"]],
      ["done", ["Fertig ohne Datum"]],
    ]);
  });

  it("groups by customer", () => {
    expect(sections("customer")).toEqual([
      "Alpin AG: Akkus",
      "Huber GmbH: Firewall",
      "none: Mitarbeiter, Angebot, Notiz, Fertig",
    ]);
  });
});

describe("own fields in the filter (A15)", () => {
  const PHASE = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0001";
  const HOURS = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0002";
  const GONE = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0009";
  const PLAN = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0011";
  const BUILD = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0012";
  const fields: ProjectFieldInfo[] = [
    {
      id: PHASE,
      name: "Phase",
      kind: "CHOICE",
      options: [
        { id: PLAN, name: "Planung" },
        { id: BUILD, name: "Bau" },
      ],
      used: 2,
    },
    { id: HOURS, name: "Stunden", kind: "NUMBER", options: [], used: 1 },
  ];
  const withFields = [
    task("Planen", { fields: { [PHASE]: PLAN, [HOURS]: 2 } }),
    task("Bauen", { fields: { [PHASE]: BUILD } }),
    task("Offen"),
  ];
  const pass = (filter: TaskFilter) =>
    withFields.filter((entry) => matches(entry, filter, NOW, ZONE)).map((entry) => entry.title);
  const base: TaskFilter = { person: null, label: null, priority: null, due: null, customer: null };

  it("lets tasks with a value, without one, or with one of the values through", () => {
    expect(pass({ ...base, fields: { [HOURS]: "set" } })).toEqual(["Planen"]);
    expect(pass({ ...base, fields: { [HOURS]: NONE } })).toEqual(["Bauen", "Offen"]);
    expect(pass({ ...base, fields: { [PHASE]: [BUILD] } })).toEqual(["Bauen"]);
    expect(pass({ ...base, fields: { [PHASE]: [PLAN, NONE] } })).toEqual(["Planen", "Offen"]);
    // Every condition must hold.
    expect(pass({ ...base, fields: { [PHASE]: [PLAN, BUILD], [HOURS]: NONE } })).toEqual(["Bauen"]);
    expect(isFiltering({ ...base, fields: { [HOURS]: "set" } })).toBe(true);
    expect(filterCount({ ...base, priority: "HIGH", fields: { [HOURS]: "set" } })).toBe(2);
  });

  it("keeps the conditions in the address and takes them off with the rest", () => {
    let params = withFieldCondition(new URLSearchParams("prio=HIGH"), PHASE, [PLAN, NONE]);
    params = withFieldCondition(params, HOURS, "set");
    expect(params.get(`feld-${PHASE}`)).toBe(`${PLAN},ohne`);
    expect(params.get(`feld-${HOURS}`)).toBe("mit");
    expect(readFilter(params).fields).toEqual({ [PHASE]: [PLAN, NONE], [HOURS]: "set" });
    expect(readFilter(withFieldCondition(params, HOURS, null)).fields).toEqual({
      [PHASE]: [PLAN, NONE],
    });
    expect(readFilter(new URLSearchParams(`feld-${HOURS}=kaputt`)).fields).toBeUndefined();
    expect(readFilter(new URLSearchParams("feld-kurz=mit")).fields).toBeUndefined();
    const cleared = withoutFilters(params);
    expect(cleared.toString()).toBe("");
  });

  it("says the conditions in words, also of a field that is gone", async () => {
    await i18next.changeLanguage("de");
    const words = filterInWords(
      { ...base, fields: { [PHASE]: [PLAN, BUILD], [HOURS]: NONE, [GONE]: "set" } },
      withFields,
      i18next.t,
      fields,
      "de",
    );
    expect(words).toEqual([
      "Phase: Planung oder Bau",
      "Stunden: ohne Wert",
      "Feld gibt es nicht mehr",
    ]);
  });

  it("groups by a choice in the order of its values, tasks without a value last", () => {
    const grouping = `field:${PHASE}` as const;
    const groups = groupTasks(
      [...withFields, task("Prüfen", { fields: { [PHASE]: PLAN } })],
      grouping,
      NOW,
      ZONE,
      fields,
    );
    expect(groups.map((group) => [group.key, group.name, group.tasks.length])).toEqual([
      [PLAN, "Planung", 2],
      [BUILD, "Bau", 1],
      [NONE, null, 1],
    ]);
    const params = withChoice(new URLSearchParams(), "group", grouping);
    expect(params.get("gruppe")).toBe(`feld-${PHASE}`);
    expect(readGrouping(params)).toBe(grouping);
    // Only a choice of the project groups; else the plain order.
    expect(usableGrouping(grouping, fields)).toBe(grouping);
    expect(usableGrouping(`field:${HOURS}`, fields)).toBe("column");
    expect(usableGrouping(`field:${GONE}`, fields)).toBe("column");
    expect(usableGrouping("person", [])).toBe("person");
  });
});
