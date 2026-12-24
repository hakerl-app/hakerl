import { randomUUID } from "node:crypto";

import {
  type CreateFieldRequest,
  FIELDS_PER_PROJECT,
  type ProjectFieldInfo,
  type UpdateFieldRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { optionsOf } from "./field-values.js";

type Db = Prisma.TransactionClient | PrismaService;

const nameTaken = () =>
  new ApiError(409, "FIELD_NAME_TAKEN", "The project has a field with this name already");

/**
 * Own fields of a project (A15, spec 4.19): who reads the project reads its fields;
 * who may edit it adds, renames, orders and deletes them, as with columns. Only projects with a
 * board have fields, at most 20; the kind of a field stays.
 */
@Injectable()
export class FieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  async list(userId: string, projectId: string): Promise<ProjectFieldInfo[]> {
    await this.projects.requireRole(userId, projectId, "READ");
    return this.listOf(this.prisma, projectId);
  }

  /** The fields of a project in their order, with how many tasks have a value. */
  async listOf(db: Db, projectId: string): Promise<ProjectFieldInfo[]> {
    const fields = await db.projectField.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const counts = await db.taskFieldValue.groupBy({
      by: ["fieldId"],
      where: { fieldId: { in: fields.map((field) => field.id) }, task: { deletedAt: null } },
      _count: { _all: true },
    });
    const used = new Map(counts.map((entry) => [entry.fieldId, entry._count._all]));
    return fields.map((field) => ({
      id: field.id,
      name: field.name,
      kind: field.kind,
      options: optionsOf(field.options),
      used: used.get(field.id) ?? 0,
    }));
  }

  async create(
    userId: string,
    projectId: string,
    input: CreateFieldRequest,
  ): Promise<ProjectFieldInfo[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const list = await this.prisma.$transaction(async (tx) => {
      await this.requireBoard(tx, projectId);
      const fields = await tx.projectField.findMany({
        where: { projectId },
        select: { position: true },
      });
      if (fields.length >= FIELDS_PER_PROJECT) {
        throw new ApiError(409, "TOO_MANY_FIELDS", "A project has at most 20 fields");
      }
      try {
        await tx.projectField.create({
          data: {
            projectId,
            name: input.name,
            kind: input.kind,
            position: Math.max(-1, ...fields.map((field) => field.position)) + 1,
            options: (input.options ?? []).map((name) => ({ id: randomUUID(), name })),
          },
        });
      } catch (error) {
        throw isUnique(error) ? nameTaken() : error;
      }
      return this.listOf(tx, projectId);
    });
    this.live.project(projectId);
    return list;
  }

  async update(
    userId: string,
    fieldId: string,
    input: UpdateFieldRequest,
  ): Promise<ProjectFieldInfo[]> {
    const field = await this.find(userId, fieldId);
    const list = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.ProjectFieldUpdateInput = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.options !== undefined) {
        if (field.kind !== "CHOICE") {
          throw new ApiError(400, "INVALID_INPUT", "Only a choice has values");
        }
        const known = new Set(optionsOf(field.options).map((option) => option.id));
        const next = input.options.map((option) => {
          if (option.id !== undefined && !known.has(option.id)) {
            throw new ApiError(400, "UNKNOWN_OPTION", "The value does not belong to the field");
          }
          return { id: option.id ?? randomUUID(), name: option.name };
        });
        const kept = new Set(next.map((option) => option.id));
        // A value that is gone is gone from every task as well.
        await tx.taskFieldValue.deleteMany({
          where: { fieldId, optionId: { in: [...known].filter((id) => !kept.has(id)) } },
        });
        data.options = next;
      }
      try {
        await tx.projectField.update({ where: { id: fieldId }, data });
      } catch (error) {
        throw isUnique(error) ? nameTaken() : error;
      }
      return this.listOf(tx, field.projectId);
    });
    this.live.project(field.projectId);
    return list;
  }

  /** Deletes a field with every value of it. */
  async remove(userId: string, fieldId: string): Promise<void> {
    const field = await this.find(userId, fieldId);
    await this.prisma.projectField.delete({ where: { id: fieldId } });
    this.live.project(field.projectId);
  }

  /** A new order: every field of the project, each once. */
  async order(
    userId: string,
    projectId: string,
    ids: readonly string[],
  ): Promise<ProjectFieldInfo[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const list = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      const fields = await tx.projectField.findMany({ where: { projectId }, select: { id: true } });
      const all = new Set(fields.map((field) => field.id));
      if (
        ids.length !== all.size ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !all.has(id))
      ) {
        throw new ApiError(400, "FIELD_ORDER", "The order names every field of the project once");
      }
      for (const [position, id] of ids.entries()) {
        await tx.projectField.update({ where: { id }, data: { position } });
      }
      return this.listOf(tx, projectId);
    });
    this.live.project(projectId);
    return list;
  }

  /** A field the user may change, by its project; a stranger finds nothing. */
  private async find(userId: string, fieldId: string) {
    const field = await this.prisma.projectField.findUnique({ where: { id: fieldId } });
    if (!field) throw new ApiError(404, "NOT_FOUND", "Field not found");
    await this.projects.requireRole(userId, field.projectId, "EDIT", "Field not found");
    return field;
  }

  /** Only a project with a board has fields: not a list, not the inbox. */
  private async requireBoard(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const [project] = await tx.$queryRaw<{ kind: string }[]>`
      SELECT kind::text FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    if (project?.kind !== "PROJECT") {
      throw new ApiError(400, "NOT_A_BOARD", "Lists and the inbox have no own fields");
    }
  }
}

function isUnique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
