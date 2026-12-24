import { aiBudgetState } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { AiSettingsService, budgetMonth } from "./ai-settings.service.js";

/**
 * Tells the admins about the monthly AI budget (spec 6.2 and 7): at 80 % and again
 * when it is reached, every active admin gets one notification. Once per month and state:
 * the key of the notification sees to that, however often this is asked.
 *
 * Asked after every AI call, and after the settings changed: a lower budget can make the
 * month "reached" without any further call.
 */
@Injectable()
export class AiBudgetService {
  private readonly logger = new Logger(AiBudgetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
  ) {}

  /** Never throws: what the caller did must not fail over a notification. */
  async tell(now = new Date()): Promise<void> {
    try {
      const stored = await this.settings.stored();
      const state = aiBudgetState(await this.settings.spentUsd(now), stored.monthlyBudgetUsd);
      if (state === "OK") return;
      const month = budgetMonth(now);
      const admins = await this.prisma.user.findMany({
        where: { role: "ADMIN", disabledAt: null },
        select: { id: true },
      });
      const told = await this.prisma.$transaction((tx) =>
        this.notifications.notify(tx, {
          type: state === "REACHED" ? "AI_BUDGET_REACHED" : "AI_BUDGET_WARNING",
          recipients: admins.map((admin) => admin.id),
          actorId: null,
          // The month the notification is about; the interface writes it out.
          title: month,
          dedupeKey: (userId) => `ai-budget:${state}:${month}:${userId}`,
        }),
      );
      // After the commit (D6): only the admins who were told now, so once per month and state.
      this.live.notifications(told);
    } catch (error) {
      this.logger.error(
        "The admins could not be told about the AI budget",
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
