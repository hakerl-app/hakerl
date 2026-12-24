import {
  AI_CALL_FUNCTIONS,
  AI_USAGE_PAGE,
  type AiCallPage,
  type AiUsage,
  type AiUsageSum,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { budgetMonth } from "./ai-settings.service.js";

/** Most months the usage offers to look back at. */
const MONTHS_BACK = 36;

/** The instant a budget month begins: the first of the month, 00:00 UTC. */
const startOf = (month: string) => new Date(`${month}-01T00:00:00.000Z`);
/** The month after: "2026-12" gives "2027-01". */
function following(month: string): string {
  const next = startOf(month);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return budgetMonth(next);
}
const sum = (row: {
  _count: { _all: number };
  _sum: {
    inputTokens: number | null;
    outputTokens: number | null;
    webSearches: number | null;
    costUsd: unknown;
  };
}): AiUsageSum => ({
  calls: row._count._all,
  inputTokens: row._sum.inputTokens ?? 0,
  outputTokens: row._sum.outputTokens ?? 0,
  webSearches: row._sum.webSearches ?? 0,
  // Six places: what the log stores. Summing in the database keeps it exact.
  costUsd: Number(row._sum.costUsd ?? 0),
});
const summed = {
  _count: { _all: true },
  _sum: { inputTokens: true, outputTokens: true, webSearches: true, costUsd: true },
} as const;
const userSummary = { select: { id: true, name: true, initials: true } } as const;

/**
 * The usage of the AI (K7, spec 6.2): tokens and cost per call, per person and per
 * month, read from the log of calls. The log holds no content, so neither does this. For
 * admins only; the controller sees to that.
 */
@Injectable()
export class AiUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Sums for one budget month; without a month the running one. */
  async month(month: string | undefined, now = new Date()): Promise<AiUsage> {
    const current = budgetMonth(now);
    const wanted = month ?? current;
    const where = { createdAt: { gte: startOf(wanted), lt: startOf(following(wanted)) } };
    const [total, perUser, perFunction, first] = await Promise.all([
      this.prisma.aiCall.aggregate({ where, ...summed }),
      this.prisma.aiCall.groupBy({ by: ["userId"], where, ...summed }),
      this.prisma.aiCall.groupBy({ by: ["function"], where, ...summed }),
      this.prisma.aiCall.findFirst({
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
    ]);
    const ids = perUser.flatMap((row) => row.userId ?? []);
    const people = await this.prisma.user.findMany({ where: { id: { in: ids } }, ...userSummary });
    const byId = new Map(people.map((person) => [person.id, person]));

    // From the month of the first call to the running one, newest first.
    const months: string[] = [];
    const oldest = first ? budgetMonth(first.createdAt) : current;
    for (let at = oldest; at <= current && months.length < 1200; at = following(at)) {
      months.unshift(at);
    }
    return {
      month: wanted,
      months: months.slice(0, MONTHS_BACK),
      total: sum(total),
      users: perUser
        .map((row) => ({
          user: row.userId === null ? null : (byId.get(row.userId) ?? null),
          ...sum(row),
        }))
        .sort(
          (a, b) =>
            b.costUsd - a.costUsd ||
            b.calls - a.calls ||
            (a.user?.name ?? "").localeCompare(b.user?.name ?? "", "de"),
        ),
      functions: AI_CALL_FUNCTIONS.flatMap((fn) => {
        const row = perFunction.find((entry) => entry.function === fn);
        return row ? [{ function: fn, ...sum(row) }] : [];
      }),
    };
  }

  /**
   * The calls of one budget month, newest first, a page at a time.
   *
   * @param before the id the page before ended with (`next`); the page continues behind it
   */
  async calls(
    month: string | undefined,
    before: string | undefined,
    now = new Date(),
  ): Promise<AiCallPage> {
    const wanted = month ?? budgetMonth(now);
    const rows = await this.prisma.aiCall.findMany({
      where: { createdAt: { gte: startOf(wanted), lt: startOf(following(wanted)) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(before === undefined ? {} : { cursor: { id: before }, skip: 1 }),
      take: AI_USAGE_PAGE + 1,
      include: { user: userSummary },
    });
    const page = rows.slice(0, AI_USAGE_PAGE);
    return {
      calls: page.map((row) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        user: row.user,
        function: row.function,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        webSearches: row.webSearches,
        costUsd: Number(row.costUsd),
        outcome: row.outcome,
      })),
      next: rows.length > AI_USAGE_PAGE ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
