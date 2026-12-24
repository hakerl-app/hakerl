import { addDays, dateInZone, projectTemplateContentSchema } from "@hakerl/shared";

import type { PrismaService } from "./database/prisma.service.js";

/** The example project of the design (design draft). */
export const DEMO_PROJECT_NAME = "Kunden-Onboarding";

/** The example project template (E2), shared with the team. */
export const DEMO_TEMPLATE_NAME = "Neuer Kunde";

const LABELS = {
  Netzwerk: "blau",
  "Microsoft 365": "violett",
  Dringend: "rot",
  Bestellung: "bernstein",
  "Vor Ort": "gruen",
} as const;
type LabelName = keyof typeof LABELS;

/** Who is responsible, by the e-mail address of the example account. */
type Person = "anna" | "max" | "tom";

interface DemoTask {
  title: string;
  description?: string;
  labels?: LabelName[];
  person: Person;
  /** Due so many days from today; negative is overdue. */
  dueInDays?: number;
  /** Starts so many days from today (A3): a bar over several days on the timeline (V61). */
  startInDays?: number;
  /** A milestone (C14): a diamond on the timeline (V61). */
  milestone?: true;
  priority?: "HIGH";
  /** Checklist: titles of the items; the first `checklistDone` are checked. */
  checklist?: string[];
  checklistDone?: number;
  /** Done so many days ago. */
  doneDaysAgo?: number;
}

/** Four columns and eight tasks, as on the board of the design. */
const COLUMNS: { name: string; tasks: DemoTask[] }[] = [
  {
    name: "Offen",
    tasks: [
      {
        title: "Firewall-Regelwerk prüfen",
        labels: ["Netzwerk"],
        person: "anna",
        startInDays: -2,
        dueInDays: 2,
        checklist: [
          "Regeln exportieren",
          "Alte Freigaben markieren",
          "Gästenetz prüfen",
          "Änderungen abstimmen",
          "Regelwerk einspielen",
        ],
        checklistDone: 2,
      },
      {
        title: "Neuen Mitarbeiter anlegen",
        labels: ["Microsoft 365", "Dringend"],
        person: "max",
        startInDays: -1,
        dueInDays: 0,
        priority: "HIGH",
      },
      {
        title: "USV-Akkus nachbestellen",
        labels: ["Bestellung"],
        person: "tom",
        dueInDays: -2,
      },
    ],
  },
  {
    name: "In Arbeit",
    tasks: [
      {
        title: "WLAN-Ausleuchtung im Lager",
        labels: ["Vor Ort"],
        person: "anna",
        startInDays: -1,
        dueInDays: 8,
        checklist: ["Grundriss besorgen", "Messpunkte festlegen", "Messung vor Ort", "Bericht"],
        checklistDone: 1,
      },
      {
        title: "Switch-Tausch vorbereiten",
        labels: ["Netzwerk"],
        person: "tom",
        // After the firewall: it waits for it (A14), see DEPENDENCIES.
        startInDays: 3,
        dueInDays: 5,
        checklist: [
          "Ports dokumentieren",
          "Konfiguration sichern",
          "Neuen Switch vorkonfigurieren",
          "Wartungsfenster abstimmen",
          "Kabel beschriften",
          "Tausch und Test",
        ],
        checklistDone: 3,
      },
    ],
  },
  {
    name: "Wartet",
    tasks: [
      {
        title: "Lizenz-Angebot freigeben lassen",
        description: "Wartet auf Kunde.",
        labels: ["Bestellung"],
        person: "max",
        dueInDays: 6,
        milestone: true,
      },
    ],
  },
  {
    name: "Erledigt",
    tasks: [
      { title: "Backup-Bericht kontrollieren", person: "max", doneDaysAgo: 1 },
      { title: "Zertifikat verlängern", person: "anna", doneDaysAgo: 2 },
    ],
  },
];

/**
 * Predecessors among the example tasks, by title (A14): the second waits for the first. A
 * line between two bars on the timeline (V61).
 */
const DEPENDENCIES: [string, string][] = [
  ["Firewall-Regelwerk prüfen", "Switch-Tausch vorbereiten"],
];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The steps of a new customer, as the example template keeps them: days from the start date,
 * a milestone at the end, and three predecessors (A14).
 */
function demoTemplate(labelIds: Record<LabelName, string>) {
  const step = (
    title: string,
    column: number,
    due: number,
    extra: { start?: number; labels?: LabelName[]; checklist?: string[]; milestone?: true } = {},
  ) => ({
    title,
    description: "",
    priority: "NONE" as const,
    labelIds: (extra.labels ?? []).map((name) => labelIds[name]),
    subtasks: (extra.checklist ?? []).map((item) => ({ title: item, minutes: null })),
    due: { day: due, time: null },
    start: extra.start ?? null,
    milestone: extra.milestone ?? false,
    column,
  });
  return projectTemplateContentSchema.parse({
    kind: "PROJECT",
    columns: [
      { name: "Offen", done: false },
      { name: "In Arbeit", done: false },
      { name: "Erledigt", done: true },
    ],
    customerId: null,
    tasks: [
      step("Kick-off mit dem Kunden", 0, 0),
      step("Zugänge anlegen", 0, 3, {
        start: 1,
        labels: ["Microsoft 365"],
        checklist: ["Konten anlegen", "Lizenzen zuweisen", "Passwörter übergeben"],
      }),
      step("Hardware bestellen", 0, 2, { labels: ["Bestellung"] }),
      step("Arbeitsplätze einrichten", 0, 7, { start: 5, labels: ["Vor Ort"] }),
      step("Schulung", 0, 9),
      step("Abnahme", 0, 10, { milestone: true }),
    ],
    dependencies: [
      { from: 0, to: 1 },
      { from: 2, to: 3 },
      { from: 3, to: 4 },
    ],
  });
}

/**
 * Loads the example project "Kunden-Onboarding": private, owned by the first person and shared
 * with the other two for editing. Dates are relative to today (Europe/Vienna), so the board
 * always shows something due today and something overdue, and the timeline bars, a line and a
 * diamond (V61). Does nothing when the owner has a project of that name already.
 *
 * @returns true when the project was created
 */
export async function seedDemoProject(
  prisma: PrismaService,
  people: Record<Person, string>,
  now = new Date(),
): Promise<boolean> {
  const existing = await prisma.project.findFirst({
    where: { name: DEMO_PROJECT_NAME, ownerId: people.anna, deletedAt: null },
    select: { id: true },
  });
  if (existing) return false;

  const today = dateInZone(now, "Europe/Vienna");
  await prisma.$transaction(async (tx) => {
    // Labels are shared by everybody and unique by name, whatever the case.
    const labelIds = {} as Record<LabelName, string>;
    for (const [name, color] of Object.entries(LABELS) as [LabelName, string][]) {
      const label =
        (await tx.label.findFirst({ where: { name: { equals: name, mode: "insensitive" } } })) ??
        (await tx.label.create({ data: { name, color } }));
      labelIds[name] = label.id;
    }

    await tx.projectTemplate.create({
      data: {
        ownerId: people.anna,
        name: DEMO_TEMPLATE_NAME,
        visibility: "TEAM",
        content: demoTemplate(labelIds),
      },
    });

    const project = await tx.project.create({
      data: {
        name: DEMO_PROJECT_NAME,
        visibility: "PRIVATE",
        ownerId: people.anna,
        // Blue, as in the design (C15).
        color: "blau",
        members: {
          create: [
            { userId: people.max, role: "EDIT" },
            { userId: people.tom, role: "EDIT" },
          ],
        },
      },
    });
    const taskIds = new Map<string, string>();
    for (const [columnPosition, column] of COLUMNS.entries()) {
      const { id: columnId } = await tx.column.create({
        data: {
          projectId: project.id,
          name: column.name,
          position: columnPosition,
          // The done column of the example board (C11).
          isDone: column.name === "Erledigt",
          // A limit of open cards on the example board (C13).
          wipLimit: column.name === "In Arbeit" ? 3 : null,
        },
      });
      for (const [position, task] of column.tasks.entries()) {
        const done = task.doneDaysAgo !== undefined;
        const day = (days: number) => new Date(`${addDays(today, days)}T00:00:00.000Z`);
        const created = await tx.task.create({
          data: {
            projectId: project.id,
            columnId,
            position,
            title: task.title,
            description: task.description ?? "",
            priority: task.priority ?? "NONE",
            creatorId: people.anna,
            done,
            doneAt: done ? new Date(now.getTime() - (task.doneDaysAgo ?? 0) * DAY_MS) : null,
            dueDate: task.dueInDays === undefined ? null : day(task.dueInDays),
            startDate: task.startInDays === undefined ? null : day(task.startInDays),
            milestone: task.milestone ?? false,
            assignees: { create: { userId: people[task.person] } },
            labels: { create: (task.labels ?? []).map((name) => ({ labelId: labelIds[name] })) },
            subtasks: {
              create: (task.checklist ?? []).map((title, index) => ({
                title,
                position: index,
                done: index < (task.checklistDone ?? 0),
              })),
            },
          },
          select: { id: true },
        });
        taskIds.set(task.title, created.id);
      }
    }
    for (const [before, after] of DEPENDENCIES) {
      const fromTaskId = taskIds.get(before);
      const toTaskId = taskIds.get(after);
      if (!fromTaskId || !toTaskId) throw new Error(`Unknown example task: ${before}, ${after}`);
      await tx.taskRelation.create({
        data: { fromTaskId, toTaskId, type: "BLOCKS", creatorId: people.anna },
      });
    }
  });
  return true;
}
