import type { BoardInfo, ProjectTemplateInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  DEMO_PROJECT_NAME,
  DEMO_TEMPLATE_NAME,
  seedDemoProject,
} from "../src/seed-demo-project.js";
import { createTestApp, get, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The example data (rules, "Qualität"): the project "Kunden-Onboarding" with four columns
// and eight tasks, as on design draft.

const NOW = new Date("2026-11-25T09:00:00.000Z");

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, role: "MEMBER" })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
});

afterAll(async () => {
  await t.close();
});

const people = () => ({ anna: ids.anna, max: ids.max, tom: ids.tom });

describe("the example project", () => {
  it("has four columns and eight tasks as in the design", async () => {
    expect(await seedDemoProject(t.prisma, people(), NOW)).toBe(true);
    const projects = (await get(t.app, "/api/projects").set("Cookie", cookies.anna).expect(200))
      .body;
    expect(projects).toMatchObject([{ name: DEMO_PROJECT_NAME, kind: "PROJECT", role: "OWNER" }]);
    const board = (
      await get(t.app, `/api/projects/${projects[0].id}/board`)
        .set("Cookie", cookies.anna)
        .expect(200)
    ).body as BoardInfo;

    expect(board.columns.map((column) => column.name)).toEqual([
      "Offen",
      "In Arbeit",
      "Wartet",
      "Erledigt",
    ]);
    const inColumn = (name: string) => {
      const column = board.columns.find((entry) => entry.name === name);
      return board.tasks
        .filter((task) => task.columnId === column?.id)
        .sort((a, b) => a.position - b.position);
    };
    expect(inColumn("Offen").map((task) => task.title)).toEqual([
      "Firewall-Regelwerk prüfen",
      "Neuen Mitarbeiter anlegen",
      "USV-Akkus nachbestellen",
    ]);
    expect(inColumn("In Arbeit")).toHaveLength(2);
    expect(inColumn("Wartet")).toHaveLength(1);
    expect(inColumn("Erledigt").map((task) => task.done)).toEqual([true, true]);
    expect(board.tasks).toHaveLength(8);

    // The details the cards show: labels, due date relative to today, checklist, the person.
    expect(inColumn("Offen")[0]).toMatchObject({
      dueDate: "2026-11-27",
      subtaskCount: 5,
      subtaskDoneCount: 2,
      labels: [{ name: "Netzwerk", color: "blau" }],
      assignees: [{ id: ids.anna }],
    });
    expect(inColumn("Offen")[1]).toMatchObject({ dueDate: "2026-11-25", priority: "HIGH" });
    expect(
      inColumn("Offen")[1]
        ?.labels.map((label) => label.name)
        .sort(),
    ).toEqual(["Dringend", "Microsoft 365"]);
    expect(inColumn("Offen")[2]).toMatchObject({ dueDate: "2026-11-23" });
  });

  it("fills the timeline: four bars, a line and a diamond (V61)", async () => {
    await seedDemoProject(t.prisma, people(), NOW);
    const tasks = await t.prisma.task.findMany({
      select: { id: true, title: true, startDate: true, dueDate: true, milestone: true },
    });
    const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
    const bars = tasks
      .filter((task) => task.startDate !== null)
      .map((task) => [task.title, day(task.startDate), day(task.dueDate)]);
    expect(bars.sort()).toEqual([
      ["Firewall-Regelwerk prüfen", "2026-11-23", "2026-11-27"],
      ["Neuen Mitarbeiter anlegen", "2026-11-24", "2026-11-25"],
      ["Switch-Tausch vorbereiten", "2026-11-28", "2026-11-30"],
      ["WLAN-Ausleuchtung im Lager", "2026-11-24", "2026-12-03"],
    ]);
    // Every bar runs over several days, and starts before it is due.
    for (const [, start, due] of bars) expect(String(start) < String(due)).toBe(true);
    expect(tasks.filter((task) => task.milestone).map((task) => task.title)).toEqual([
      "Lizenz-Angebot freigeben lassen",
    ]);
    // The switch waits for the firewall, and starts after it is due: no warning.
    const titleOf = new Map(tasks.map((task) => [task.id, task.title]));
    const relations = await t.prisma.taskRelation.findMany();
    expect(
      relations.map((relation) => [
        relation.type,
        titleOf.get(relation.fromTaskId),
        titleOf.get(relation.toTaskId),
      ]),
    ).toEqual([["BLOCKS", "Firewall-Regelwerk prüfen", "Switch-Tausch vorbereiten"]]);
  });

  it("is private: the two colleagues edit, nobody else sees it", async () => {
    await seedDemoProject(t.prisma, people(), NOW);
    for (const who of ["max", "tom"] as const) {
      const mine = (await get(t.app, "/api/projects").set("Cookie", cookies[who]).expect(200)).body;
      expect(mine).toMatchObject([{ name: DEMO_PROJECT_NAME, role: "EDIT" }]);
    }
    expect(
      (await get(t.app, "/api/projects").set("Cookie", cookies.fremd).expect(200)).body,
    ).toEqual([]);
  });

  it("is loaded once: a second run changes nothing and reuses existing labels", async () => {
    await t.prisma.label.create({ data: { name: "netzwerk", color: "gruen" } });
    expect(await seedDemoProject(t.prisma, people(), NOW)).toBe(true);
    expect(await seedDemoProject(t.prisma, people(), NOW)).toBe(false);
    expect(await t.prisma.project.count()).toBe(1);
    expect(await t.prisma.task.count()).toBe(8);
    // The label that was there before is used, not doubled.
    expect(await t.prisma.label.count()).toBe(5);
    expect(await t.prisma.projectTemplate.count()).toBe(1);
  });

  it('brings the project template "Neuer Kunde", shared with the team (E2)', async () => {
    await seedDemoProject(t.prisma, people(), NOW);
    const templates = (
      await get(t.app, "/api/project-templates").set("Cookie", cookies.fremd).expect(200)
    ).body as ProjectTemplateInfo[];
    expect(templates).toMatchObject([
      {
        name: DEMO_TEMPLATE_NAME,
        visibility: "TEAM",
        mine: false,
        kind: "PROJECT",
        columns: ["Offen", "In Arbeit", "Erledigt"],
        taskCount: 6,
        milestoneCount: 1,
        days: 10,
      },
    ]);
    // Used once, it makes a project of its own with the days from the start date.
    const created = await post(t.app, `/api/project-templates/${templates[0]?.id ?? ""}/apply`)
      .set("Cookie", cookies.fremd)
      .send({ name: "Kunde Huber", start: "2027-01-04" })
      .expect(201);
    const board = (
      await get(t.app, `/api/projects/${created.body.id as string}/board`)
        .set("Cookie", cookies.fremd)
        .expect(200)
    ).body as BoardInfo;
    expect(board.tasks.find((task) => task.title === "Abnahme")).toMatchObject({
      dueDate: "2027-01-14",
      milestone: true,
    });
    expect(board.dependencies).toHaveLength(3);
  });
});
