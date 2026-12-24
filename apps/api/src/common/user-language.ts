import { type Language, languageOf } from "@hakerl/shared";

import type { PrismaService } from "../database/prisma.service.js";

/** The language of an account (J8), where a service knows only its id. */
export async function languageOfUser(
  prisma: Pick<PrismaService, "user">,
  userId: string,
): Promise<Language> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { language: true } });
  return languageOf(user?.language);
}

/** "2026-12-21" as "21.12.2026" or "21 Dec 2026"; without the year "21.12." or "21 Dec". */
export function writtenDay(date: string, language: Language, year = true): string {
  const [y = "", month = "", day = ""] = date.split("-");
  if (language === "de") return `${day}.${month}.${year ? y : ""}`;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00.000Z`));
}
