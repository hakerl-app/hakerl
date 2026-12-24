import {
  type AttachmentLimits,
  type CreateLinkRequest,
  createLinkRequestSchema,
  type TaskDetails,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import type { Request, Response } from "express";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { AttachmentsService } from "./attachments.service.js";

/**
 * Content-Disposition with the file name twice (RFC 6266): a plain ASCII copy for old clients
 * and the real name in UTF-8.
 * Example: attachment; filename="Angebot M_rz.pdf"; filename*=UTF-8''Angebot%20M%C3%A4rz.pdf
 */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const utf8 = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** Files and links on tasks (A10). Access follows the task; see AttachmentsService. */
@Controller()
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  /** What an upload may be: size and file types. */
  @Get("attachments/limits")
  limits(): AttachmentLimits {
    return this.attachments.limits();
  }

  /**
   * Upload of one file. The request body is the file itself (any content type but JSON), the
   * name comes in the query: POST /api/tasks/:id/attachments?name=Angebot.pdf
   */
  @Post("tasks/:id/attachments")
  upload(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("name") name: unknown,
    @Req() request: Request,
  ): Promise<TaskDetails> {
    const length = Number(request.headers["content-length"]);
    return this.attachments.upload(
      auth.user.id,
      id,
      typeof name === "string" ? name : "",
      request,
      Number.isFinite(length) ? length : undefined,
    );
  }

  @Post("tasks/:id/links")
  addLink(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createLinkRequestSchema }) body: CreateLinkRequest,
  ): Promise<TaskDetails> {
    return this.attachments.addLink(auth.user.id, id, body);
  }

  /**
   * Sends a file to a user who may read its task. Pictures may be shown inside the page;
   * everything else is a download. The browser must not guess a type, run anything from the
   * file or keep a copy.
   */
  @Get("attachments/:id/file")
  async file(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.attachments.download(auth.user.id, id);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    response.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.stream, {
      type: file.contentType,
      length: file.size,
      disposition: contentDisposition(file.inline ? "inline" : "attachment", file.name),
    });
  }

  /**
   * The cover of a card (C15): the body is the small copy as a picture, at most 256 kB; its
   * type comes from its bytes, not from Content-Type.
   */
  @Put("attachments/:id/cover")
  setCover(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<TaskDetails> {
    const length = Number(request.headers["content-length"]);
    return this.attachments.setCover(
      auth.user.id,
      id,
      request,
      Number.isFinite(length) ? length : undefined,
    );
  }

  @Delete("attachments/:id/cover")
  removeCover(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<TaskDetails> {
    return this.attachments.removeCover(auth.user.id, id);
  }

  /** The small copy of a cover, with the same headers as a file. */
  @Get("attachments/:id/cover")
  async cover(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.attachments.cover(auth.user.id, id);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    response.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.stream, {
      type: file.contentType,
      disposition: contentDisposition("inline", file.name),
    });
  }

  @Delete("attachments/:id")
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<TaskDetails> {
    return this.attachments.remove(auth.user.id, id);
  }
}
