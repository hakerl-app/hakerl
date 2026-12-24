import {
  addDays,
  type CustomerOverview,
  type CustomerPage,
  dateInZone,
  planState,
  isProjectColor,
  REPORT_TASKS_MAX,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { CustomersService } from "../customers/customers.service.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import type { Actor } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";
import { taskPlaces } from "./task-places.js";
import { TimeReportService } from "./time-report.service.js";

const DUE = { done: true, dueDate: true, dueAt: true, deadline: true } as const;
type DueRow = Prisma.TaskGetPayload<{ select: typeof DUE }>;

/**
 * The customers and what is going on with them (C17). Everybody reads the list of customers;
 * projects, tasks and time count only as far as the signed-in user can read them.
 */
@Injectable()
export class CustomerReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
    private readonly time: TimeReportService,
  ) {}

  async list(actor: Actor, now = new Date()): Promise<CustomerOverview[]> {
    const [customers, tasks] = await Promise.all([
      this.customers.list(),
      this.openTasks(actor, {}),
    ]);
    const counts = new Map<string, { open: number; overdue: number }>();
    for (const task of tasks) {
      const count = counts.get(task.customerId) ?? { open: 0, overdue: 0 };
      count.open += 1;
      if (isOverdue(task, now, actor.timezone)) count.overdue += 1;
      counts.set(task.customerId, count);
    }
    return customers.map((customer) => ({
      ...customer,
      ...(counts.get(customer.id) ?? { open: 0, overdue: 0 }),
    }));
  }

  async page(actor: Actor, customerId: string, now = new Date()): Promise<CustomerPage> {
    const customer = (await this.customers.list()).find((entry) => entry.id === customerId);
    if (!customer) throw new ApiError(404, "NOT_FOUND", "Customer not found");
    const mine = (await this.openTasks(actor, belongsTo(customerId))).filter(
      (task) => task.customerId === customerId,
    );
    const [projects, tasks, minutes] = await Promise.all([
      this.projectsOf(actor, customerId, now),
      this.views.inOrder(
        actor,
        mine.map((task) => task.id),
        REPORT_TASKS_MAX,
      ),
      this.minutes(actor, customerId, now),
    ]);
    return {
      customer,
      projects,
      tasks,
      open: mine.length,
      overdue: mine.filter((task) => isOverdue(task, now, actor.timezone)).length,
      minutes,
    };
  }

  /** The open tasks of the user's daily work that belong to a customer, with only their dates. */
  private async openTasks(actor: Actor, only: Prisma.TaskWhereInput) {
    const where: Prisma.TaskWhereInput = {
      ...only,
      done: false,
      deletedAt: null,
      archivedAt: null,
      ...this.projects.taskActiveWhere(actor.id),
    };
    const [rows, places] = await Promise.all([
      this.prisma.task.findMany({ where, select: { id: true, ...DUE } }),
      taskPlaces(this.prisma, this.projects, actor.id, where, { active: true }),
    ]);
    return rows.flatMap((row) => {
      const customer = places.get(row.id)?.customer;
      return customer ? [{ ...row, customerId: customer.id }] : [];
    });
  }

  /** The active projects of the customer and how many of their tasks are open and done. */
  private async projectsOf(actor: Actor, customerId: string, now: Date) {
    const projects = await this.prisma.project.findMany({
      where: { ...this.projects.activeWhere(actor.id), customerId },
      select: {
        id: true,
        name: true,
        kind: true,
        color: true,
        tasks: { where: { deletedAt: null, archivedAt: null }, select: DUE },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return projects.map(({ tasks, color, ...project }) => ({
      ...project,
      color: isProjectColor(color) ? color : null,
      open: tasks.filter((task) => !task.done).length,
      overdue: tasks.filter((task) => isOverdue(task, now, actor.timezone)).length,
      done: tasks.filter((task) => task.done).length,
    }));
  }

  /** The time spent for the customer in the running and in the last month (A19). */
  private async minutes(actor: Actor, customerId: string, now: Date) {
    const today = dateInZone(now, actor.timezone);
    const month = `${today.slice(0, 7)}-01`;
    const lastDay = addDays(month, -1);
    const sum = async (from: string, to: string) =>
      (await this.time.report(actor.id, { from, to, customerId, groupBy: "customer" })).minutes;
    const [running, last] = await Promise.all([
      // To the end of the month: time may be entered for a day ahead.
      sum(month, addDays(`${addDays(month, 31).slice(0, 7)}-01`, -1)),
      sum(`${lastDay.slice(0, 7)}-01`, lastDay),
    ]);
    return { month: running, lastMonth: last };
  }
}

/** A first look in the database; what a task belongs to for the reader is decided afterwards. */
function belongsTo(customerId: string): Prisma.TaskWhereInput {
  return {
    OR: [
      { customerId },
      {
        customerId: null,
        OR: [{ project: { customerId } }, { placements: { some: { project: { customerId } } } }],
      },
    ],
  };
}

function isOverdue(task: DueRow, now: Date, timezone: string): boolean {
  const due = {
    done: task.done,
    dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
    dueAt: task.dueAt?.toISOString() ?? null,
    deadline: task.deadline?.toISOString().slice(0, 10) ?? null,
  };
  return planState(due, now, timezone) === "overdue";
}
