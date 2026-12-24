import {
  type CreatedWebhook,
  type CreateWebhookRequest,
  createWebhookSchema,
  type UpdateWebhookRequest,
  updateWebhookSchema,
  type UpdateWebhookSettingsRequest,
  updateWebhookSettingsSchema,
  type WebhookDeliveryInfo,
  type WebhookInfo,
  type WebhookSettingsInfo,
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
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";

import {
  Auth,
  type AuthContext,
  Roles,
  SessionOnly,
  withSession,
} from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { WebhookSettingsService } from "./webhook-settings.service.js";
import { WebhooksService } from "./webhooks.service.js";

/**
 * The own webhooks (F5). Only with a session: a token never makes or sees webhooks, and the
 * secret of the signature comes only to the browser that made it.
 */
@SessionOnly()
@Controller("webhooks")
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    private readonly live: LiveEventsService,
  ) {}

  /** Whether webhooks are allowed here; the settings show "Schnittstellen" only then. */
  @Get("status")
  async status(): Promise<{ enabled: boolean }> {
    return { enabled: await this.webhooks.enabled() };
  }

  @Get()
  list(@Auth() auth: AuthContext): Promise<WebhookInfo[]> {
    return this.webhooks.list(auth.user.id);
  }

  /** The answer holds the secret of the signature, once. */
  @UseGuards(ThrottlerGuard)
  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Body({ schema: createWebhookSchema }) body: CreateWebhookRequest,
    @Req() request: Request,
  ): Promise<CreatedWebhook> {
    const made = await this.webhooks.create(
      auth.user,
      withSession(auth).session.id,
      body,
      clientOf(request),
    );
    // The other windows of the user show the webhook in their list (D6); never its secret.
    this.live.me(auth.user.id);
    return made;
  }

  @Patch(":id")
  async update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateWebhookSchema }) body: UpdateWebhookRequest,
    @Req() request: Request,
  ): Promise<WebhookInfo> {
    const changed = await this.webhooks.update(auth.user.id, id, body, clientOf(request));
    this.live.me(auth.user.id);
    return changed;
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.webhooks.remove(auth.user.id, id, clientOf(request));
    this.live.me(auth.user.id);
  }

  @Get(":id/deliveries")
  deliveries(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<WebhookDeliveryInfo[]> {
    return this.webhooks.deliveries(auth.user.id, id);
  }

  /** Sends a "ping" right away (at most five a minute). */
  @Post(":id/test")
  @HttpCode(202)
  test(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<WebhookDeliveryInfo> {
    return this.webhooks.test(auth.user.id, id);
  }
}

/** Einstellungen → System, "Webhooks": allowed or not, and hosts in the own network. */
@Roles("ADMIN")
@Controller("system/webhooks")
export class WebhookSettingsController {
  constructor(private readonly settings: WebhookSettingsService) {}

  @Get()
  get(): Promise<WebhookSettingsInfo> {
    return this.settings.get();
  }

  @Put()
  set(
    @Auth() auth: AuthContext,
    @Body({ schema: updateWebhookSettingsSchema }) body: UpdateWebhookSettingsRequest,
    @Req() request: Request,
  ): Promise<WebhookSettingsInfo> {
    return this.settings.set(body, { actorId: auth.user.id, client: clientOf(request) });
  }
}
