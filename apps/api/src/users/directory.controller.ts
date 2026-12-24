import type { UserSummary } from "@hakerl/shared";
import { Controller, Get } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";

/**
 * The people one can share with, assign to or mention: every signed-in user may read the
 * active accounts, with name and initials only (no address, no role).
 */
@Controller("directory")
export class DirectoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("users")
  users(): Promise<UserSummary[]> {
    return this.prisma.user.findMany({
      where: { disabledAt: null },
      select: { id: true, name: true, initials: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }
}
