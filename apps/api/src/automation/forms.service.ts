import { randomBytes } from "node:crypto";

import {
  FORM_REQUESTS_PER_DAY,
  FORM_REQUESTS_PER_MINUTE,
  FORM_TOKEN_PATTERN,
  type FormRequest,
  type FormRequestDone,
  type FormView,
  type ProjectFormInfo,
  type SaveFormRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, TasksService } from "../tasks/tasks.service.js";

/** One answer for every form that is hidden: no address, switched off, project put aside. */
const NOT_FOUND = "Form not found";
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** A new secret part of the address: 24 random bytes, 32 URL-safe characters. */
const newToken = () => randomBytes(24).toString("base64url");

interface FormRow {
  readonly token: string;
  readonly enabled: boolean;
  readonly title: string;
  readonly intro: string;
  readonly askDescription: boolean;
  readonly askDue: boolean;
  readonly assigneeId: string | null;
  readonly columnId: string | null;
  readonly labelIds: readonly string[];
}

const infoOf = (form: FormRow): ProjectFormInfo => ({
  enabled: form.enabled,
  token: form.token,
  title: form.title,
  intro: form.intro,
  askDescription: form.askDescription,
  askDue: form.askDue,
  assigneeId: form.assigneeId,
  columnId: form.columnId,
  labelIds: [...form.labelIds],
});

/** A project without a form yet: switched off, with what a new one starts with. */
const NO_FORM: ProjectFormInfo = {
  enabled: false,
  token: null,
  title: "",
  intro: "",
  askDescription: true,
  askDue: false,
  assigneeId: null,
  columnId: null,
  labelIds: [],
};

/** Where a form can be reached: switched on, in a project that is neither archived nor gone. */
const reachableWhere = (token: string): Prisma.ProjectFormWhereInput => ({
  token,
  enabled: true,
  project: { deletedAt: null, archivedAt: null, kind: { not: "INBOX" } },
});

/**
 * The form of a project (E5, spec 4.20): an internal request form. Who reads the project
 * reads its form; who may edit it sets it up and gives it a new address. Anybody signed in fills
 * it in through its address, also without access to the project, and learns nothing about the
 * project: every hidden case is the same 404, the answer names only what was sent.
 */
@Injectable()
export class FormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly live: LiveEventsService,
  ) {}

  async get(userId: string, projectId: string): Promise<ProjectFormInfo> {
    await this.projects.requireRole(userId, projectId, "READ");
    const form = await this.prisma.projectForm.findUnique({ where: { projectId } });
    return form ? infoOf(form) : NO_FORM;
  }

  /** Saves the whole form; the first save gives it its address. */
  async save(userId: string, projectId: string, input: SaveFormRequest): Promise<ProjectFormInfo> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    await this.check(projectId, input);
    const data = {
      enabled: input.enabled,
      title: input.title,
      intro: input.intro,
      askDescription: input.askDescription,
      askDue: input.askDue,
      assigneeId: input.assigneeId,
      columnId: input.columnId,
      labelIds: input.labelIds,
      // Rules set off by a request act as the person who saved the form last (E3).
      setUpById: userId,
    };
    const form = await this.prisma.projectForm.upsert({
      where: { projectId },
      create: { projectId, token: newToken(), ...data },
      update: data,
    });
    this.live.project(projectId);
    return infoOf(form);
  }

  /** A new address: the old one stops working at once. */
  async newAddress(userId: string, projectId: string): Promise<ProjectFormInfo> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const found = await this.prisma.projectForm.findUnique({
      where: { projectId },
      select: { id: true },
    });
    if (!found) throw new ApiError(404, "NOT_FOUND", "The project has no form yet");
    const form = await this.prisma.projectForm.update({
      where: { id: found.id },
      data: { token: newToken() },
    });
    this.live.project(projectId);
    return infoOf(form);
  }

  /** What somebody who fills the form in sees: title, introduction and the fields it asks for. */
  async view(token: string): Promise<FormView> {
    const form = await this.reachable(this.prisma, token);
    return {
      title: form.title,
      intro: form.intro,
      askDescription: form.askDescription,
      askDue: form.askDue,
    };
  }

  /**
   * A request: a new task in the project of the form, created by the person who sent it. At most
   * FORM_REQUESTS_PER_MINUTE per person and minute, FORM_REQUESTS_PER_DAY per form and day.
   */
  async submit(actor: Actor, token: string, request: FormRequest): Promise<FormRequestDone> {
    await this.reachable(this.prisma, token);
    const { done, after } = await this.prisma.$transaction(async (tx) => {
      // One request at a time per person, over all forms, then per form: both limits count
      // right, also for requests sent at the same moment. Always in this order.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hakerl:form-requests:${actor.id}`}))`;
      const form = await this.reachable(tx, token);
      await tx.$queryRaw`SELECT id FROM project_forms WHERE id = ${form.id}::uuid FOR UPDATE`;
      const now = Date.now();
      const [mine, today] = await Promise.all([
        tx.formRequest.count({
          where: { userId: actor.id, createdAt: { gt: new Date(now - MINUTE_MS) } },
        }),
        tx.formRequest.count({
          where: { formId: form.id, createdAt: { gt: new Date(now - DAY_MS) } },
        }),
      ]);
      if (mine >= FORM_REQUESTS_PER_MINUTE || today >= FORM_REQUESTS_PER_DAY) {
        throw new ApiError(429, "TOO_MANY_REQUESTS", "Too many requests; try again later");
      }
      const task = await this.tasks.insertFromForm(
        tx,
        actor,
        form.projectId,
        {
          title: request.title,
          // Only what the form asks for.
          ...(form.askDescription && request.description !== undefined
            ? { description: request.description }
            : {}),
          ...(form.askDue && request.due !== undefined ? { due: request.due } : {}),
        },
        {
          columnId: form.columnId,
          labelIds: await this.labelsLeft(tx, form.labelIds),
          assigneeId: await this.assignee(tx, form),
          via: {
            kind: "FORM",
            name: form.title,
            projectId: form.projectId,
            rulesActAs: form.setUpById,
          },
        },
      );
      await tx.formRequest.create({
        data: { formId: form.id, userId: actor.id, taskId: task.id },
      });
      return {
        done: { title: task.title, createdAt: task.createdAt.toISOString() },
        after: task.after,
      };
    });
    after();
    return done;
  }

  /** The form behind an address, if anybody signed in may fill it in; else 404. */
  private async reachable(db: Prisma.TransactionClient | PrismaService, token: string) {
    const form = FORM_TOKEN_PATTERN.test(token)
      ? await db.projectForm.findFirst({
          where: reachableWhere(token),
          include: { project: { select: { ownerId: true } } },
        })
      : null;
    if (!form) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    return form;
  }

  /**
   * Who gets the request: the person of the form while they have access to the project, else
   * its owner; nobody when not even the owner can (a disabled account).
   */
  private async assignee(
    tx: Prisma.TransactionClient,
    form: { projectId: string; assigneeId: string | null; project: { ownerId: string } },
  ): Promise<string | null> {
    const allowed = new Set(
      (await this.projects.peopleWithAccess(form.projectId, tx)).map((person) => person.id),
    );
    if (form.assigneeId !== null && allowed.has(form.assigneeId)) return form.assigneeId;
    return allowed.has(form.project.ownerId) ? form.project.ownerId : null;
  }

  /** The labels of the form that still exist. */
  private async labelsLeft(
    tx: Prisma.TransactionClient,
    labelIds: readonly string[],
  ): Promise<string[]> {
    if (labelIds.length === 0) return [];
    const found = await tx.label.findMany({
      where: { id: { in: [...labelIds] } },
      select: { id: true },
    });
    const left = new Set(found.map((label) => label.id));
    return labelIds.filter((id) => left.has(id));
  }

  /** Person, column and labels must fit the project; never the inbox, never the done column. */
  private async check(projectId: string, input: SaveFormRequest): Promise<void> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true },
    });
    if (project.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox has no form");
    }
    if (input.assigneeId !== null) {
      const allowed = await this.projects.peopleWithAccess(projectId);
      if (!allowed.some((person) => person.id === input.assigneeId)) {
        throw new ApiError(
          400,
          "ASSIGNEE_WITHOUT_ACCESS",
          "Only people with access to the project can be named",
        );
      }
    }
    if (input.columnId !== null) {
      const column = await this.prisma.column.findFirst({
        where: { id: input.columnId, projectId },
        select: { isDone: true },
      });
      if (!column) {
        throw new ApiError(400, "UNKNOWN_COLUMN", "The column is not one of the project");
      }
      if (column.isDone) {
        throw new ApiError(400, "FORM_DONE_COLUMN", "Requests cannot land in the done column");
      }
    }
    if (
      input.labelIds.length > 0 &&
      (await this.prisma.label.count({ where: { id: { in: input.labelIds } } })) !==
        input.labelIds.length
    ) {
      throw new ApiError(400, "UNKNOWN_LABEL", "A label does not exist");
    }
  }
}
