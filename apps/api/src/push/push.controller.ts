import {
  type PushConfig,
  type PushDevice,
  type PushSubscriptionRequest,
  pushSubscriptionSchema,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";

import { Auth, type AuthContext, SessionOnly, withSession } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";

/** The most devices one person signs up for push. */
export const MAX_DEVICES = 10;

/**
 * The devices of the signed-in user that take push messages (D5). Every query is bound to
 * the user's own id: somebody else's device does not exist for them. A device belongs to the
 * session that signed it up and goes with it.
 */
// Devices belong to a browser session, never to an access token (F5).
@SessionOnly()
@Controller("push")
export class PushController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly system: SystemSettingsService,
  ) {}

  /** Whether push is on, and the public key for the browser. */
  @Get("config")
  config(): Promise<PushConfig> {
    return this.system.pushConfig();
  }

  @Get("subscriptions")
  async list(@Auth() auth: AuthContext): Promise<PushDevice[]> {
    const { session } = withSession(auth);
    const devices = await this.prisma.pushSubscription.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true, createdAt: true, lastSuccessAt: true, sessionId: true },
    });
    return devices.map((device) => ({
      id: device.id,
      label: device.label,
      createdAt: device.createdAt.toISOString(),
      lastSuccessAt: device.lastSuccessAt?.toISOString() ?? null,
      current: device.sessionId === session.id,
    }));
  }

  /**
   * Signs up this device, or updates it: the address at the push service is the key. Taken by
   * another account before (the same browser, signed in as somebody else), it moves over.
   */
  @Post("subscriptions")
  @HttpCode(200)
  async subscribe(
    @Auth() auth: AuthContext,
    @Body({ schema: pushSubscriptionSchema }) body: PushSubscriptionRequest,
  ): Promise<PushDevice> {
    if (!(await this.system.pushConfig()).enabled) {
      throw new ApiError(409, "PUSH_NOT_SET_UP", "Push is not switched on");
    }
    const data = {
      userId: auth.user.id,
      sessionId: withSession(auth).session.id,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      label: body.label ?? null,
    };
    const device = await this.prisma.$transaction(async (tx) => {
      const stored = await tx.pushSubscription.upsert({
        where: { endpoint: body.endpoint },
        create: { endpoint: body.endpoint, ...data },
        update: data,
      });
      // At most ten devices a person: the oldest beyond that go. One message never becomes
      // a flood of requests to the push services.
      const beyond = await tx.pushSubscription.findMany({
        // This device stays; of the others the newest nine.
        where: { userId: auth.user.id, id: { not: stored.id } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: MAX_DEVICES - 1,
        select: { id: true },
      });
      if (beyond.length > 0) {
        await tx.pushSubscription.deleteMany({
          where: { id: { in: beyond.map((entry) => entry.id) } },
        });
      }
      return stored;
    });
    return {
      id: device.id,
      label: device.label,
      createdAt: device.createdAt.toISOString(),
      lastSuccessAt: device.lastSuccessAt?.toISOString() ?? null,
      current: true,
    };
  }

  /** Removes one of the own devices. */
  @Delete("subscriptions/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    const { count } = await this.prisma.pushSubscription.deleteMany({
      where: { id, userId: auth.user.id },
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Device not found");
  }
}
