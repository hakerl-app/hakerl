import type { ReadStream } from "node:fs";
import type { Readable } from "node:stream";

import {
  ATTACHMENT_TYPES,
  attachmentContentType,
  type AttachmentLimits,
  cleanFileName,
  COVER_MAX_BYTES,
  COVER_MAX_PX,
  type CreateLinkRequest,
  isCoverSource,
  isInlineImage,
  type TaskDetails,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { HistoryService } from "../tasks/history.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { AttachmentsStorage, TooLargeError } from "./attachments.storage.js";
import { matchesSignature } from "./file-signature.js";
import { pictureSize, pictureType } from "./image-size.js";

/** One answer for "no such attachment" and "an attachment you may not know about". */
const NOT_FOUND = "Attachment not found";
/** Files younger than this are left alone by the sweep: their upload may still be running. */
const SWEEP_MIN_AGE_MS = 60 * 60 * 1000;

/** The small copy of a cover, for a user who may read its task (C15). */
export interface CoverDownload {
  readonly stream: ReadStream;
  readonly name: string;
  readonly contentType: string;
}

/** Reads a whole body into memory, at most `max` bytes; more throws TooLargeError. */
async function readAll(source: Readable, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new TooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export interface FileDownload {
  readonly stream: ReadStream;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  /** True for pictures the browser may show inside the page. */
  readonly inline: boolean;
}

/**
 * Files and links on tasks (A10). An attachment inherits the rights of its task: reading needs
 * any role in the project, adding and removing needs "Bearbeiten". Rights are checked before a
 * single byte of an upload is read.
 */
@Injectable()
export class AttachmentsService {
  private readonly maxBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly storage: AttachmentsStorage,
    @Inject(ENV) env: Env,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {
    this.maxBytes = env.ATTACHMENT_MAX_MB * 1024 * 1024;
  }

  limits(): AttachmentLimits {
    return { maxBytes: this.maxBytes, extensions: Object.keys(ATTACHMENT_TYPES) };
  }

  /**
   * Stores the body of a request as a file of the task.
   * @param declaredLength the Content-Length header, when the client sent one
   */
  async upload(
    userId: string,
    taskId: string,
    rawName: string,
    body: Readable,
    declaredLength: number | undefined,
  ): Promise<TaskDetails> {
    const { projectId } = await this.tasks.requireAccess(userId, taskId, "EDIT");
    const name = cleanFileName(rawName);
    if (!name) throw new ApiError(400, "INVALID_INPUT", "A file name is required");
    const contentType = attachmentContentType(name);
    if (!contentType) {
      throw new ApiError(415, "FILE_TYPE_NOT_ALLOWED", "This file type is not allowed");
    }
    if (declaredLength !== undefined && declaredLength > this.maxBytes) throw this.tooLarge();

    const file = await this.storage.receive(body, this.maxBytes).catch((error: unknown) => {
      throw error instanceof TooLargeError ? this.tooLarge() : error;
    });
    try {
      if (file.size === 0) throw new ApiError(400, "FILE_EMPTY", "The file is empty");
      if (!matchesSignature(contentType, file.head)) {
        throw new ApiError(
          415,
          "FILE_TYPE_NOT_ALLOWED",
          "The content does not match the file extension",
        );
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.attachment.create({
          data: {
            taskId,
            kind: "FILE",
            name,
            storageKey: file.key,
            contentType,
            size: file.size,
            creatorId: userId,
          },
        });
        await this.history.record(tx, [
          {
            taskId,
            projectId,
            actorId: userId,
            kind: "ATTACHMENT_ADDED",
            after: { name, kind: "FILE" },
          },
        ]);
      });
    } catch (error) {
      await this.storage.remove(file.key);
      throw error;
    }
    this.live.project(projectId, [taskId]);
    return this.tasks.get(userId, taskId);
  }

  async addLink(userId: string, taskId: string, link: CreateLinkRequest): Promise<TaskDetails> {
    const { projectId } = await this.tasks.requireAccess(userId, taskId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      await tx.attachment.create({
        data: {
          taskId,
          kind: "LINK",
          name: link.title ?? link.url,
          url: link.url,
          creatorId: userId,
        },
      });
      await this.history.record(tx, [
        {
          taskId,
          projectId,
          actorId: userId,
          kind: "ATTACHMENT_ADDED",
          after: { name: link.title ?? link.url, kind: "LINK" },
        },
      ]);
    });
    this.live.project(projectId, [taskId]);
    return this.tasks.get(userId, taskId);
  }

  /** Opens a file for a user who may read its task. */
  async download(userId: string, attachmentId: string): Promise<FileDownload> {
    const attachment = await this.find(attachmentId);
    await this.tasks.requireAccess(userId, attachment.taskId, "READ", NOT_FOUND);
    if (attachment.kind !== "FILE" || !attachment.storageKey || !attachment.contentType) {
      throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    }
    return {
      stream: this.storage.open(attachment.storageKey),
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size ?? 0,
      inline: isInlineImage(attachment.contentType),
    };
  }

  /**
   * Makes a picture of the task its cover (C15, plan step 8). The body is the
   * small copy the browser made: at most 256 kB and 640 px on each side. Its type comes from
   * its bytes alone, its size from its header; it is never decoded here. Another cover of the
   * task loses its mark; the small copies that are no longer needed go after the commit.
   */
  async setCover(
    userId: string,
    attachmentId: string,
    body: Readable,
    declaredLength: number | undefined,
  ): Promise<TaskDetails> {
    const attachment = await this.find(attachmentId);
    const { projectId } = await this.tasks.requireAccess(
      userId,
      attachment.taskId,
      "EDIT",
      NOT_FOUND,
    );
    if (attachment.kind !== "FILE" || !isCoverSource(attachment.contentType)) {
      throw new ApiError(
        400,
        "NOT_A_COVER_IMAGE",
        "Only a PNG, JPEG or WebP picture can be the cover",
      );
    }
    if (declaredLength !== undefined && declaredLength > COVER_MAX_BYTES) {
      throw this.tooLarge(COVER_MAX_BYTES);
    }
    const bytes = await readAll(body, COVER_MAX_BYTES).catch((error: unknown) => {
      throw error instanceof TooLargeError ? this.tooLarge(COVER_MAX_BYTES) : error;
    });
    const type = pictureType(bytes);
    if (!type) {
      throw new ApiError(415, "FILE_TYPE_NOT_ALLOWED", "The cover must be a PNG, JPEG or WebP");
    }
    const size = pictureSize(bytes, type);
    if (!size || size.width < 1 || size.height < 1) {
      throw new ApiError(400, "COVER_UNREADABLE", "The size of the picture cannot be read");
    }
    if (size.width > COVER_MAX_PX || size.height > COVER_MAX_PX) {
      throw new ApiError(400, "COVER_TOO_LARGE", "The cover is larger than 640 px", {
        maxPx: COVER_MAX_PX,
      });
    }

    const key = await this.storage.store(bytes);
    let unused: string[];
    try {
      unused = await this.prisma.$transaction(async (tx) => {
        // One change of the cover of a task at a time.
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${attachment.taskId}::uuid FOR UPDATE`;
        const current = await tx.attachment.findUnique({ where: { id: attachment.id } });
        if (!current) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
        const before = await tx.attachment.findMany({
          where: { taskId: attachment.taskId, isCover: true },
          select: { id: true, name: true, coverKey: true },
        });
        await tx.attachment.updateMany({
          where: { taskId: attachment.taskId, isCover: true },
          data: { isCover: false, coverKey: null, coverType: null },
        });
        await tx.attachment.update({
          where: { id: attachment.id },
          data: { isCover: true, coverKey: key, coverType: type },
        });
        const previous = before[0];
        if (previous?.id !== attachment.id) {
          await this.history.record(tx, [
            {
              taskId: attachment.taskId,
              projectId,
              actorId: userId,
              kind: "CHANGED",
              field: "cover",
              before: previous?.name ?? null,
              after: current.name,
            },
          ]);
        }
        return before.flatMap((entry) => (entry.coverKey ? [entry.coverKey] : []));
      });
    } catch (error) {
      await this.storage.remove(key);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "COVER_CHANGED", "The cover of this task changed meanwhile");
      }
      throw error;
    }
    for (const old of unused) await this.storage.remove(old);
    this.live.project(projectId, [attachment.taskId]);
    return this.tasks.get(userId, attachment.taskId);
  }

  /** Takes the cover off its task (C15); the picture stays an attachment. */
  async removeCover(userId: string, attachmentId: string): Promise<TaskDetails> {
    const attachment = await this.find(attachmentId);
    const { projectId } = await this.tasks.requireAccess(
      userId,
      attachment.taskId,
      "EDIT",
      NOT_FOUND,
    );
    const unused = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${attachment.taskId}::uuid FOR UPDATE`;
      const current = await tx.attachment.findUnique({ where: { id: attachment.id } });
      if (!current?.isCover) return null;
      await tx.attachment.update({
        where: { id: attachment.id },
        data: { isCover: false, coverKey: null, coverType: null },
      });
      await this.history.record(tx, [
        {
          taskId: attachment.taskId,
          projectId,
          actorId: userId,
          kind: "CHANGED",
          field: "cover",
          before: current.name,
          after: null,
        },
      ]);
      return current.coverKey;
    });
    if (unused) await this.storage.remove(unused);
    this.live.project(projectId, [attachment.taskId]);
    return this.tasks.get(userId, attachment.taskId);
  }

  /** Opens the small copy of a cover for a user who may read its task (C15). */
  async cover(userId: string, attachmentId: string): Promise<CoverDownload> {
    const attachment = await this.find(attachmentId);
    await this.tasks.requireAccess(userId, attachment.taskId, "READ", NOT_FOUND);
    if (!attachment.isCover || !attachment.coverKey || !attachment.coverType) {
      throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    }
    return {
      stream: this.storage.open(attachment.coverKey),
      name: attachment.name,
      contentType: attachment.coverType,
    };
  }

  /** Removes a file or link for good; attachments have no trash of their own. */
  async remove(userId: string, attachmentId: string): Promise<TaskDetails> {
    const attachment = await this.find(attachmentId);
    const { projectId } = await this.tasks.requireAccess(
      userId,
      attachment.taskId,
      "EDIT",
      NOT_FOUND,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.attachment.delete({ where: { id: attachment.id } });
      await this.history.record(tx, [
        {
          taskId: attachment.taskId,
          projectId,
          actorId: userId,
          kind: "ATTACHMENT_REMOVED",
          before: { name: attachment.name, kind: attachment.kind },
        },
      ]);
    });
    this.live.project(projectId, [attachment.taskId]);
    if (attachment.storageKey) await this.storage.remove(attachment.storageKey);
    // The small copy of a cover goes along (C15).
    if (attachment.coverKey) await this.storage.remove(attachment.coverKey);
    return this.tasks.get(userId, attachment.taskId);
  }

  /**
   * Removes files that no attachment points to any more: left behind when the server stopped
   * between writing a file and storing its row, or between deleting a row and its file.
   * @returns the number of files removed
   */
  async sweepOrphans(now = new Date()): Promise<number> {
    const keys = await this.storage.keysOlderThan(new Date(now.getTime() - SWEEP_MIN_AGE_MS));
    if (keys.length === 0) return 0;
    const known = await this.prisma.attachment.findMany({
      where: { OR: [{ storageKey: { in: keys } }, { coverKey: { in: keys } }] },
      select: { storageKey: true, coverKey: true },
    });
    // A file in use is a file of an attachment or the small copy of a cover (C15).
    const inUse = new Set(
      known.flatMap((attachment) => [attachment.storageKey, attachment.coverKey]),
    );
    const orphans = keys.filter((key) => !inUse.has(key));
    for (const key of orphans) await this.storage.remove(key);
    return orphans.length;
  }

  private async find(attachmentId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (!attachment) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    return attachment;
  }

  private tooLarge(maxBytes = this.maxBytes): ApiError {
    return new ApiError(413, "FILE_TOO_LARGE", "The file is too large", { maxBytes });
  }
}
