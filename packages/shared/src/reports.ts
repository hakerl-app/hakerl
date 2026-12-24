import { z } from "zod";

import { addDays, mondayOf } from "./calendar.js";
import type { CustomerInfo, UserSummary } from "./directory.js";
import { calendarDateSchema, type PlanFields, planDay, planState } from "./due.js";
import type { ProjectColor, ProjectKind } from "./projects.js";
import type { ViewTask } from "./views.js";

// Reports (A19, C17, C18, plan "Phase 20"): time, customers and workload.
// Each counts only what the signed-in user can read; admins are no exception.

export const TIME_REPORT_GROUPS = ["customer", "project", "person", "month"] as const;
export type TimeReportGroup = (typeof TIME_REPORT_GROUPS)[number];

/** The longest period of a report, in days. */
export const TIME_REPORT_MAX_DAYS = 366;
/** The most lines of the export; more is refused instead of filling the memory. */
export const TIME_REPORT_MAX_ENTRIES = 50_000;
/** The filter "no customer" and the row of entries without one. */
export const NO_CUSTOMER = "none";

const period = {
  from: calendarDateSchema,
  to: calendarDateSchema,
  customerId: z.union([z.uuid(), z.literal(NO_CUSTOMER)]).optional(),
  projectId: z.uuid().optional(),
  userId: z.uuid().optional(),
};
const isPeriod = ({ from, to }: { from: string; to: string }) =>
  from <= to && to < addDays(from, TIME_REPORT_MAX_DAYS);
const PERIOD_ERROR = {
  error: `must be a period of at most ${String(TIME_REPORT_MAX_DAYS)} days`,
  path: ["to"],
};

/** Query of GET /api/reports/time/export. */
export const timeExportQuerySchema = z.strictObject(period).refine(isPeriod, PERIOD_ERROR);
export type TimeExportQuery = z.infer<typeof timeExportQuerySchema>;

/** Query of GET /api/reports/time. */
export const timeReportQuerySchema = z
  .strictObject({ ...period, groupBy: z.enum(TIME_REPORT_GROUPS) })
  .refine(isPeriod, PERIOD_ERROR);
export type TimeReportQuery = z.infer<typeof timeReportQuerySchema>;

/** A name to choose in a filter. */
export interface ReportChoice {
  readonly id: string;
  readonly name: string;
}

export interface TimeReportRow {
  /** Id of the customer, project or person, or the month ("YYYY-MM"). Null: none of them. */
  readonly id: string | null;
  /** Null for a month, for no customer and for a deleted account: the interface has the words. */
  readonly name: string | null;
  readonly minutes: number;
  readonly entries: number;
}

export interface TimeReport {
  readonly from: string;
  readonly to: string;
  readonly groupBy: TimeReportGroup;
  readonly minutes: number;
  readonly entries: number;
  /** The most time first; months in their order. */
  readonly rows: readonly TimeReportRow[];
  /** What appears in the period, whatever the filters say: the choices of the filters. */
  readonly choices: {
    readonly customers: readonly ReportChoice[];
    readonly projects: readonly ReportChoice[];
    readonly people: readonly ReportChoice[];
  };
}

/** One row of GET /api/reports/customers (C17): every customer, with the tasks the user reads. */
export interface CustomerOverview extends CustomerInfo {
  /** Open tasks in active projects. */
  readonly open: number;
  readonly overdue: number;
}

/** A project of a customer and how it stands (C17). */
export interface CustomerProject {
  readonly id: string;
  readonly name: string;
  readonly kind: ProjectKind;
  readonly color: ProjectColor | null;
  readonly open: number;
  readonly overdue: number;
  readonly done: number;
}

/** The most open tasks the page of a customer and a cell of the workload bring. */
export const REPORT_TASKS_MAX = 200;

/** GET /api/reports/customers/:id (C17). */
export interface CustomerPage {
  readonly customer: CustomerInfo;
  /** Active projects and lists the user sees, by name. */
  readonly projects: readonly CustomerProject[];
  /** The first open tasks, earliest due date first. */
  readonly tasks: readonly ViewTask[];
  readonly open: number;
  readonly overdue: number;
  /** Time spent (A19) in the running and in the last month. */
  readonly minutes: { readonly month: number; readonly lastMonth: number };
}

/** The weeks of the workload (C18): the running one and the five after it. */
export const WORKLOAD_WEEKS = 6;
/** From this much work left in one week on, the cell says so in words (40 hours). */
export const WORKLOAD_MUCH_MINUTES = 40 * 60;

/** Where an open task stands in the workload: a Monday, or one of the three other columns. */
export type WorkloadCellKey = "overdue" | "later" | "none" | (string & {});

/** The Mondays of the weeks the workload shows, seen from a day. */
export function workloadWeeks(today: string): string[] {
  const first = mondayOf(today);
  return Array.from({ length: WORKLOAD_WEEKS }, (_, index) => addDays(first, 7 * index));
}

/** The column of an open task: overdue counts there, whatever its week. */
export function workloadCell(task: PlanFields, now: Date, timeZone: string, today: string): string {
  const day = planDay(task, timeZone);
  if (!day) return "none";
  if (planState(task, now, timeZone) === "overdue") return "overdue";
  const monday = mondayOf(day);
  return monday <= addDays(mondayOf(today), 7 * (WORKLOAD_WEEKS - 1)) ? monday : "later";
}

/** The work left by the estimate (A16): never less than nothing; null without an estimate. */
export function minutesLeft(task: {
  readonly estimateMinutes?: number | null;
  readonly loggedMinutes?: number;
}): number | null {
  if (task.estimateMinutes == null) return null;
  return Math.max(0, task.estimateMinutes - (task.loggedMinutes ?? 0));
}

export interface WorkloadCell {
  readonly tasks: number;
  /** Work left of the tasks with an estimate. */
  readonly minutes: number;
  /** How many of the tasks have no estimate. */
  readonly withoutEstimate: number;
}

export interface WorkloadRow {
  /** Null: the tasks nobody is assigned to. */
  readonly user: UserSummary | null;
  /** By "overdue", the Monday of a week, "later" or "none"; a missing cell is empty. */
  readonly cells: Readonly<Record<string, WorkloadCell>>;
  readonly total: WorkloadCell;
}

/** GET /api/reports/workload (C18). */
export interface Workload {
  /** The Mondays of the weeks, the running one first. */
  readonly weeks: readonly string[];
  /** All active people by name, then the tasks without anybody. */
  readonly rows: readonly WorkloadRow[];
}

/** The person of the row "nobody" in the query of GET /api/reports/workload/tasks. */
export const NOBODY = "none";

/** Query of GET /api/reports/workload/tasks: one cell of the table. */
export const workloadTasksQuerySchema = z.strictObject({
  userId: z.union([z.uuid(), z.literal(NOBODY)]),
  cell: z.union([z.enum(["overdue", "later", "none"]), calendarDateSchema]),
});
export type WorkloadTasksQuery = z.infer<typeof workloadTasksQuerySchema>;

/** What the weekly report (D12) groups its tasks by. */
export const WEEK_REPORT_GROUPS = ["project", "customer"] as const;
export type WeekReportGroupBy = (typeof WEEK_REPORT_GROUPS)[number];
/** Everything the user reads, or only the own tasks: assigned, or nobody's in an own project. */
export const WEEK_REPORT_SCOPES = ["all", "mine"] as const;
export type WeekReportScope = (typeof WEEK_REPORT_SCOPES)[number];
/** The parts of the report, in their order. */
export const WEEK_REPORT_PARTS = ["done", "overdue", "next"] as const;
export type WeekReportPartName = (typeof WEEK_REPORT_PARTS)[number];
/** The most tasks one part names; `total` counts them all. */
export const WEEK_REPORT_TASKS_MAX = 200;
/** The most tasks one part names in the mail; the page has the rest. */
export const WEEK_MAIL_TASKS_MAX = 25;
/** When the mail goes out: Friday from 15:00 on, on the person's own clocks. */
export const WEEK_MAIL_WEEKDAY = 5;
export const WEEK_MAIL_HOUR = 15;

/** Query of GET /api/reports/week: any day of the week that is asked for. */
export const weekReportQuerySchema = z.strictObject({
  week: calendarDateSchema,
  scope: z.enum(WEEK_REPORT_SCOPES),
});
export type WeekReportQuery = z.infer<typeof weekReportQuerySchema>;

export interface WeekReportTask {
  readonly id: string;
  readonly title: string;
  readonly project: ReportChoice;
  readonly customer: ReportChoice | null;
  /** The day it was done, or the day that is overdue or comes next. */
  readonly day: string;
  readonly people: readonly string[];
}

export interface WeekReportPart {
  readonly total: number;
  /** The first WEEK_REPORT_TASKS_MAX of them, the earliest day first. */
  readonly tasks: readonly WeekReportTask[];
}

/** GET /api/reports/week (D12). */
export interface WeekReport extends Readonly<Record<WeekReportPartName, WeekReportPart>> {
  /** Monday and Sunday of the week. */
  readonly from: string;
  readonly to: string;
}

/**
 * The tasks of a part by project or customer, the groups by name; tasks without a customer
 * come last, under null.
 */
export function groupWeekTasks(
  tasks: readonly WeekReportTask[],
  groupBy: WeekReportGroupBy,
): { readonly group: ReportChoice | null; readonly tasks: readonly WeekReportTask[] }[] {
  const groups = new Map<string | null, { group: ReportChoice | null; tasks: WeekReportTask[] }>();
  for (const task of tasks) {
    const group = groupBy === "project" ? task.project : task.customer;
    const entry = groups.get(group?.id ?? null) ?? { group, tasks: [] };
    groups.set(group?.id ?? null, entry);
    entry.tasks.push(task);
  }
  return [...groups.values()].sort((a, b) =>
    a.group && b.group ? a.group.name.localeCompare(b.group.name, "de") : a.group ? -1 : 1,
  );
}
