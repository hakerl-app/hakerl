import {
  type CreateLabelRequest,
  createLabelRequestSchema,
  type LabelInfo,
  type UpdateLabelRequest,
  updateLabelRequestSchema,
} from "@hakerl/shared";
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
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";

const labelInfo = { id: true, name: true, color: true } as const;

function translate(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002")
      throw new ApiError(409, "NAME_TAKEN", "A label with this name already exists");
    if (error.code === "P2025") throw new ApiError(404, "NOT_FOUND", "Label not found");
  }
  throw error;
}

/**
 * Labels (A9): coloured keywords, one list for all projects. Everybody reads the list and may
 * add a label; renaming and deleting changes it for everyone and is left to admins.
 */
@Controller("labels")
export class LabelsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  @Get()
  list(): Promise<LabelInfo[]> {
    return this.prisma.label.findMany({ select: labelInfo, orderBy: { name: "asc" } });
  }

  @Post()
  async create(
    @Body({ schema: createLabelRequestSchema }) body: CreateLabelRequest,
  ): Promise<LabelInfo> {
    try {
      const label = await this.prisma.label.create({ data: body, select: labelInfo });
      this.live.labels();
      return label;
    } catch (error) {
      translate(error);
    }
  }

  @Roles("ADMIN")
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateLabelRequestSchema }) body: UpdateLabelRequest,
  ): Promise<LabelInfo> {
    try {
      const label = await this.prisma.label.update({
        where: { id },
        data: {
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.color === undefined ? {} : { color: body.color }),
        },
        select: labelInfo,
      });
      // The cards that carry it look different on every board: the browsers reload those too.
      this.live.labels();
      return label;
    } catch (error) {
      translate(error);
    }
  }

  /** Deletes the label and removes it from every task. */
  @Roles("ADMIN")
  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.label.deleteMany({ where: { id } });
      if (count === 0) throw new ApiError(404, "NOT_FOUND", "Label not found");
      await recordAudit(tx, {
        kind: "LABEL_DELETED",
        actorId: auth.user.id,
        client: clientOf(request),
        details: { labelId: id },
      });
    });
    this.live.labels();
  }
}
