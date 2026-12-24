import {
  type CreateNoteRequest,
  type NoteInfo,
  NOTES_PER_PROJECT,
  type NoteSummary,
  type ProjectRole,
  type TaskNote,
  TASKS_PER_NOTE,
  TRASH_DAYS,
  type TrashedNote,
  type UpdateNoteRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { TasksService } from "../tasks/tasks.service.js";

/** One answer for "no such note" and "a note you may not know about". */
const NOT_FOUND = "Note not found";
const PERSON = { select: { id: true, name: true, initials: true } } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Characters of the text the list shows, and how many are read for it. */
const EXCERPT = 160;
const EXCERPT_READ = 500;

/** Notes deleted before this instant are past their time in the trash. */
const cutoff = (now: Date) => new Date(now.getTime() - TRASH_DAYS * DAY_MS);

/** The beginning of a Markdown text as one plain line. */
export function excerptOf(body: string): string {
  const plain = body
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[#>]+|[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/[*_`~]{1,3}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > EXCERPT ? `${plain.slice(0, EXCERPT).trimEnd()} …` : plain;
}

/**
 * Notes (C19, spec 4.24): pages of text of a project or list. Who reads the project
 * reads them, who edits it writes them. A change names the version it started from, so nobody
 * overwrites what somebody else wrote in between.
 */
@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly live: LiveEventsService,
  ) {}

  /** The notes of a project by title, without their texts. */
  async list(userId: string, projectId: string): Promise<NoteSummary[]> {
    await this.projects.requireRole(userId, projectId, "READ");
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        title: string;
        start: string;
        updated_at: Date;
        user_id: string | null;
        name: string | null;
        initials: string | null;
      }[]
    >`
      SELECT n.id, n.title, left(n.body, ${EXCERPT_READ}) AS start, n.updated_at,
             u.id AS user_id, u.name, u.initials
      FROM notes n LEFT JOIN users u ON u.id = n.updated_by_id
      WHERE n.project_id = ${projectId}::uuid AND n.deleted_at IS NULL`;
    return rows
      .map((row) => ({
        id: row.id,
        title: row.title,
        excerpt: excerptOf(row.start),
        updatedAt: row.updated_at.toISOString(),
        updatedBy:
          row.user_id === null
            ? null
            : { id: row.user_id, name: row.name ?? "", initials: row.initials ?? "" },
      }))
      .sort(
        (a, b) =>
          a.title.localeCompare(b.title, "de", { numeric: true }) || a.id.localeCompare(b.id),
      );
  }

  async get(userId: string, noteId: string): Promise<NoteInfo> {
    const { role } = await this.find(userId, noteId, "READ");
    const note = await this.prisma.note.findFirst({
      where: { id: noteId, deletedAt: null },
      include: {
        project: { select: { name: true } },
        createdBy: PERSON,
        updatedBy: PERSON,
        tasks: {
          where: { task: { deletedAt: null, ...taskVisibleWhere(userId) } },
          select: { task: { select: { id: true, title: true, done: true } } },
          orderBy: [{ createdAt: "asc" }, { taskId: "asc" }],
        },
      },
    });
    if (!note) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    return {
      id: note.id,
      projectId: note.projectId,
      projectName: note.project.name,
      role,
      title: note.title,
      body: note.body,
      version: note.version,
      createdAt: note.createdAt.toISOString(),
      createdBy: note.createdBy,
      updatedAt: note.updatedAt.toISOString(),
      updatedBy: note.updatedBy,
      tasks: note.tasks.map((entry) => entry.task),
    };
  }

  async create(userId: string, projectId: string, input: CreateNoteRequest): Promise<NoteInfo> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const id = await this.prisma.$transaction(async (tx) => {
      await this.requireRoom(tx, projectId);
      const note = await tx.note.create({
        data: { projectId, ...input, createdById: userId, updatedById: userId },
        select: { id: true },
      });
      return note.id;
    });
    this.live.project(projectId, []);
    return this.get(userId, id);
  }

  async update(
    userId: string,
    noteId: string,
    { version, title, body }: UpdateNoteRequest,
  ): Promise<NoteInfo> {
    const { projectId } = await this.find(userId, noteId, "EDIT");
    // The version is part of the condition: of two changes that started from the same text
    // only the first one is saved.
    const saved = await this.prisma.note.updateMany({
      where: { id: noteId, version, deletedAt: null },
      data: {
        ...(title === undefined ? {} : { title }),
        ...(body === undefined ? {} : { body }),
        version: { increment: 1 },
        updatedById: userId,
        updatedAt: new Date(),
      },
    });
    if (saved.count === 0) {
      throw new ApiError(409, "NOTE_CHANGED", "Somebody else changed the note in between");
    }
    await this.tell(projectId, noteId);
    return this.get(userId, noteId);
  }

  /** Puts a note into the trash; for 30 days it can be brought back. */
  async remove(userId: string, noteId: string): Promise<void> {
    const { projectId } = await this.find(userId, noteId, "EDIT");
    await this.prisma.note.updateMany({
      where: { id: noteId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await this.tell(projectId, noteId);
  }

  /** The notes in the trash of a project, most recently deleted first. */
  async trash(userId: string, projectId: string, now = new Date()): Promise<TrashedNote[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const notes = await this.prisma.note.findMany({
      where: { projectId, deletedAt: { gte: cutoff(now) } },
      orderBy: [{ deletedAt: "desc" }, { id: "asc" }],
      select: { id: true, title: true, deletedAt: true },
    });
    return notes.flatMap((note) =>
      note.deletedAt
        ? [
            {
              id: note.id,
              title: note.title,
              deletedAt: note.deletedAt.toISOString(),
              purgeAt: new Date(note.deletedAt.getTime() + TRASH_DAYS * DAY_MS).toISOString(),
            },
          ]
        : [],
    );
  }

  async restore(userId: string, noteId: string, now = new Date()): Promise<NoteInfo> {
    const note = await this.prisma.note.findFirst({
      where: { id: noteId, deletedAt: { gte: cutoff(now) } },
      select: { projectId: true },
    });
    if (!note) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    await this.projects.requireRole(userId, note.projectId, "EDIT", NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      await this.requireRoom(tx, note.projectId);
      await tx.note.updateMany({
        where: { id: noteId, deletedAt: { not: null } },
        data: { deletedAt: null },
      });
    });
    await this.tell(note.projectId, noteId);
    return this.get(userId, noteId);
  }

  /** Links a note with a task the user can read; both need not be in the same project. */
  async link(userId: string, noteId: string, taskId: string): Promise<NoteInfo> {
    const { projectId } = await this.find(userId, noteId, "EDIT");
    await this.tasks.requireAccess(userId, taskId, "READ");
    await this.prisma.$transaction(async (tx) => {
      // One at a time, so that the count holds.
      await tx.$queryRaw`SELECT 1 FROM notes WHERE id = ${noteId}::uuid FOR UPDATE`;
      const linked = await tx.noteTask.findMany({ where: { noteId }, select: { taskId: true } });
      if (linked.some((entry) => entry.taskId === taskId)) return;
      if (linked.length >= TASKS_PER_NOTE) {
        throw new ApiError(409, "TOO_MANY_LINKS", `A note names at most ${TASKS_PER_NOTE} tasks`);
      }
      await tx.noteTask.create({ data: { noteId, taskId } });
    });
    this.live.project(projectId, [taskId]);
    return this.get(userId, noteId);
  }

  async unlink(userId: string, noteId: string, taskId: string): Promise<NoteInfo> {
    const { projectId } = await this.find(userId, noteId, "EDIT");
    await this.tasks.requireAccess(userId, taskId, "READ");
    await this.prisma.noteTask.deleteMany({ where: { noteId, taskId } });
    this.live.project(projectId, [taskId]);
    return this.get(userId, noteId);
  }

  /** The notes a task is linked with, by title: those of projects the user reads. */
  async ofTask(userId: string, taskId: string): Promise<TaskNote[]> {
    await this.tasks.requireAccess(userId, taskId, "READ");
    const notes = await this.prisma.note.findMany({
      where: {
        deletedAt: null,
        tasks: { some: { taskId } },
        project: this.projects.accessibleWhere(userId),
      },
      select: { id: true, title: true, projectId: true, project: { select: { name: true } } },
    });
    return notes
      .map(({ project, ...note }) => ({ ...note, projectName: project.name }))
      .sort((a, b) => a.title.localeCompare(b.title, "de") || a.id.localeCompare(b.id));
  }

  private async find(
    userId: string,
    noteId: string,
    minimum: ProjectRole,
  ): Promise<{ projectId: string; role: ProjectRole }> {
    const note = await this.prisma.note.findFirst({
      where: { id: noteId, deletedAt: null },
      select: { projectId: true },
    });
    if (!note) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    const role = await this.projects.requireRole(userId, note.projectId, minimum, NOT_FOUND);
    return { projectId: note.projectId, role };
  }

  /** Throws when the project is full, or is the inbox. The row lock keeps the count true. */
  private async requireRoom(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const [project] = await tx.$queryRaw<{ kind: string }[]>`
      SELECT kind::text FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    if (project?.kind === "INBOX") {
      throw new ApiError(400, "INVALID_INPUT", "The inbox has no notes");
    }
    if ((await tx.note.count({ where: { projectId, deletedAt: null } })) >= NOTES_PER_PROJECT) {
      throw new ApiError(
        409,
        "TOO_MANY_NOTES",
        `A project holds at most ${NOTES_PER_PROJECT} notes`,
      );
    }
  }

  /** The people of the project, with the tasks that name the note. */
  private async tell(projectId: string, noteId: string): Promise<void> {
    const linked = await this.prisma.noteTask.findMany({
      where: { noteId },
      select: { taskId: true },
    });
    this.live.project(
      projectId,
      linked.map((entry) => entry.taskId),
    );
  }
}
