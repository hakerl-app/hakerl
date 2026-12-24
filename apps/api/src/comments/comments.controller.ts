import { type CommentInfo, type CommentRequest, commentRequestSchema } from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { CommentsService } from "./comments.service.js";

/** Comments on tasks (A11). Access follows the task; see CommentsService. */
@Controller()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get("tasks/:id/comments")
  list(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<CommentInfo[]> {
    return this.comments.list(auth.user.id, id);
  }

  @Post("tasks/:id/comments")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: commentRequestSchema }) body: CommentRequest,
  ): Promise<CommentInfo> {
    return this.comments.create(auth.user.id, id, body);
  }

  @Patch("comments/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: commentRequestSchema }) body: CommentRequest,
  ): Promise<CommentInfo> {
    return this.comments.update(auth.user.id, id, body);
  }

  @Delete("comments/:id")
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.comments.remove(auth.user.id, id);
  }
}
