import { languageOfUser } from "../common/user-language.js";
import { moveRelativeReminders } from "../reminders/reminder-times.js";
import {
  type AdminUser,
  DEFAULT_COLUMN_NAMES,
  DEFAULT_LANGUAGE,
  emailSchema,
  INBOX_NAMES,
  type Language,
  LANGUAGES,
  passwordSchema,
  type SystemRole,
  SYSTEM_ROLES,
  type UpdateProfileRequest,
  type UpdateUserRequest,
} from "@hakerl/shared";
import { Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { type AuditBy, auditData, recordAudit } from "../audit/audit-entry.js";
import { hashPassword } from "../auth/password.js";
import type { ClientInfo } from "../common/client-info.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { LiveHub } from "../live/live-hub.js";
import { Prisma, type User } from "../generated/prisma/client.js";

export const createUserSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1).max(120),
  /** Short code for avatars; derived from the name when omitted. */
  initials: z.string().trim().min(1).max(4).optional(),
  password: passwordSchema,
  role: z.enum(SYSTEM_ROLES).default("MEMBER"),
  /** True for passwords set by someone else: the user must replace it at the next sign-in. */
  mustChangePassword: z.boolean().default(false),
  language: z.enum(LANGUAGES).default(DEFAULT_LANGUAGE),
});
export type CreateUserInput = z.input<typeof createUserSchema>;

/** "Anna Kern" -> "AK", "anna" -> "AN", "Max Peter Huber" -> "MH". */
export function deriveInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  const last = words.length > 1 ? (words.at(-1) ?? "") : "";
  const letters = last ? `${first.charAt(0)}${last.charAt(0)}` : first.slice(0, 2);
  return letters.toUpperCase();
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    // Absent where the service is used without the app (seed, unit tests).
    @Optional() private readonly live?: LiveHub,
    @Optional() private readonly liveEvents?: LiveEventsService,
  ) {}

  /**
   * Creates an account. Throws a ZodError for invalid input and 409 for a taken e-mail address.
   * The audit log names the admin who did it; without one (a command, the seed) the system.
   */
  async create(input: CreateUserInput, by: AuditBy = {}): Promise<User> {
    const data = createUserSchema.parse(input);
    const passwordHash = await hashPassword(data.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: data.email,
            name: data.name,
            initials: data.initials?.toUpperCase() ?? deriveInitials(data.name),
            passwordHash,
            role: data.role,
            mustChangePassword: data.mustChangePassword,
            language: data.language,
          },
        });
        await recordAudit(tx, {
          kind: "USER_CREATED",
          actorId: by.actorId,
          targetUserId: user.id,
          client: by.client,
          details: { role: user.role },
        });
        return user;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "EMAIL_TAKEN", "A user with this e-mail address already exists");
      }
      throw error;
    }
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  }

  /** The language of an account (J8), e.g. for a mail to it. */
  languageOf(userId: string): Promise<Language> {
    return languageOfUser(this.prisma, userId);
  }

  countByRole(role: SystemRole): Promise<number> {
    return this.prisma.user.count({ where: { role } });
  }

  /** All accounts for the user administration, sorted by name. */
  async list(): Promise<AdminUser[]> {
    const users = await this.prisma.user.findMany({ orderBy: [{ name: "asc" }, { email: "asc" }] });
    return users.map(toAdminUser);
  }

  /**
   * Changes an account as an admin. Admins cannot block or demote themselves, and the last
   * active admin cannot be blocked or demoted, so the system always stays manageable.
   * Blocking an account also ends all of its sessions.
   */
  async update(
    actorId: string,
    userId: string,
    changes: UpdateUserRequest,
    client: ClientInfo = {},
  ): Promise<AdminUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new ApiError(404, "NOT_FOUND", "User not found");

    const demotes = changes.role === "MEMBER" && user.role === "ADMIN";
    const blocks = changes.disabled === true && !user.disabledAt;
    if ((demotes || blocks) && userId === actorId) {
      throw new ApiError(400, "OWN_ACCOUNT", "Admins cannot block or demote themselves");
    }
    if ((demotes || blocks) && user.role === "ADMIN" && !user.disabledAt) {
      const activeAdmins = await this.prisma.user.count({
        where: { role: "ADMIN", disabledAt: null },
      });
      if (activeAdmins <= 1) {
        throw new ApiError(400, "LAST_ADMIN", "The last active admin cannot be blocked or demoted");
      }
    }

    const data: Prisma.UserUpdateInput = {};
    if (changes.name !== undefined) data.name = changes.name;
    if (changes.initials !== undefined) data.initials = changes.initials.toUpperCase();
    if (changes.role !== undefined) data.role = changes.role;
    if (changes.disabled !== undefined) {
      data.disabledAt = changes.disabled ? (user.disabledAt ?? new Date()) : null;
    }
    const unblocks = changes.disabled === false && user.disabledAt !== null;
    // Which fields really change, by name: the audit log keeps names and the role, no values.
    const fields = [
      ...(changes.name !== undefined && changes.name !== user.name ? ["name"] : []),
      ...(changes.initials !== undefined && changes.initials.toUpperCase() !== user.initials
        ? ["initials"]
        : []),
      ...(changes.role !== undefined && changes.role !== user.role ? ["role"] : []),
    ];
    const entry = (kind: "USER_CHANGED" | "USER_BLOCKED" | "USER_UNBLOCKED", details = {}) =>
      this.prisma.auditEvent.create({
        data: auditData({ kind, actorId, targetUserId: userId, client, details }),
      });
    const [updated] = await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data }),
      // Blocked: every session, access token (F5) and calendar subscription (F4) ends.
      ...(blocks
        ? [
            this.prisma.session.deleteMany({ where: { userId } }),
            this.prisma.apiToken.deleteMany({ where: { userId } }),
            this.prisma.calendarFeed.deleteMany({ where: { userId } }),
          ]
        : []),
      ...(fields.length > 0
        ? [
            entry("USER_CHANGED", {
              fields,
              ...(fields.includes("role") ? { role: changes.role ?? null } : {}),
            }),
          ]
        : []),
      ...(blocks ? [entry("USER_BLOCKED")] : []),
      ...(unblocks ? [entry("USER_UNBLOCKED")] : []),
    ]);
    if (blocks) this.live?.closeUser(userId);
    // The user's own other tabs show the new name or role (D6); a blocked user has none left.
    const changed =
      (changes.name !== undefined && changes.name !== user.name) ||
      (changes.initials !== undefined && changes.initials.toUpperCase() !== user.initials) ||
      (changes.role !== undefined && changes.role !== user.role);
    if (changed && !blocks) this.liveEvents?.me(userId);
    return toAdminUser(updated);
  }

  /**
   * Sets a new temporary password (spec 4.8): the user must change it at the next
   * sign-in. Ends all sessions of that user and lifts a lock after failed sign-ins.
   */
  async resetPassword(
    userId: string,
    temporaryPassword: string,
    by: AuditBy = {},
  ): Promise<AdminUser> {
    const passwordHash = await hashPassword(passwordSchema.parse(temporaryPassword));
    try {
      const [updated] = await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id: userId },
          data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
        }),
        this.prisma.session.deleteMany({ where: { userId } }),
        this.prisma.apiToken.deleteMany({ where: { userId } }),
        this.prisma.calendarFeed.deleteMany({ where: { userId } }),
        // Whoever had the account may have added a passkey (I13).
        this.prisma.passkey.deleteMany({ where: { userId } }),
        this.prisma.auditEvent.create({
          data: auditData({
            kind: "PASSWORD_RESET",
            actorId: by.actorId,
            targetUserId: userId,
            client: by.client,
          }),
        }),
      ]);
      this.live?.closeUser(userId);
      return toAdminUser(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new ApiError(404, "NOT_FOUND", "User not found");
      }
      throw error;
    }
  }

  /**
   * What users change about themselves: name, initials, time zone, language (J8), appearance (J5), effects
   * and sounds (J6), the after-hours guard (B13) and the voice of the AI (K17).
   */
  async updateProfile(userId: string, changes: UpdateProfileRequest): Promise<User> {
    const data: Prisma.UserUpdateInput = {};
    if (changes.name !== undefined) data.name = changes.name;
    if (changes.initials !== undefined) data.initials = changes.initials.toUpperCase();
    if (changes.timezone !== undefined) data.timezone = changes.timezone;
    if (changes.language !== undefined) data.language = changes.language;
    if (changes.theme !== undefined) {
      data.themeTemplate = changes.theme.template;
      data.themeMode = changes.theme.mode;
      if (changes.theme.background !== undefined) {
        data.themeBackground = changes.theme.background;
      }
      if (changes.theme.blur !== undefined) data.themeBlur = changes.theme.blur;
    }
    if (changes.effectsEnabled !== undefined) data.effectsEnabled = changes.effectsEnabled;
    if (changes.soundsEnabled !== undefined) data.soundsEnabled = changes.soundsEnabled;
    if (changes.afterHoursGuard !== undefined) data.afterHoursGuard = changes.afterHoursGuard;
    if (changes.singleKeyShortcuts !== undefined) {
      data.singleKeyShortcuts = changes.singleKeyShortcuts;
    }
    if (changes.aiTone !== undefined) data.aiTone = changes.aiTone;
    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { timezone: true },
      });
      // Noted when the zone really changes: the daily limit of AI calls looks at it (K8).
      if (changes.timezone !== undefined && changes.timezone !== before.timezone) {
        data.timezoneChangedAt = new Date();
      }
      const user = await tx.user.update({ where: { id: userId }, data });
      // "09:00 on the due day" is a different instant in another time zone (A4).
      if (changes.timezone !== undefined) await moveRelativeReminders(tx, { userId }, new Date());
      // The inbox has a fixed name, and only its owner sees it: it follows the language (J8).
      if (changes.language !== undefined) await renameInbox(tx, userId, changes.language);
      return user;
    });
    // Profile, appearance, time zone and own reminders in the user's other tabs (D6).
    this.liveEvents?.me(userId);
    return updated;
  }
}

/** Gives the inbox and its first column the names of a language, unless the user renamed it. */
async function renameInbox(
  tx: Prisma.TransactionClient,
  userId: string,
  language: Language,
): Promise<void> {
  const own = { ownerId: userId, kind: "INBOX" as const };
  await tx.project.updateMany({
    where: { ...own, name: { in: Object.values(INBOX_NAMES) } },
    data: { name: INBOX_NAMES[language] },
  });
  await tx.column.updateMany({
    where: { project: own, name: { in: Object.values(DEFAULT_COLUMN_NAMES) } },
    data: { name: DEFAULT_COLUMN_NAMES[language] },
  });
}

export function toAdminUser(user: User): AdminUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    initials: user.initials,
    role: user.role,
    disabled: user.disabledAt !== null,
    mustChangePassword: user.mustChangePassword,
    lockedUntil:
      user.lockedUntil && user.lockedUntil > new Date() ? user.lockedUntil.toISOString() : null,
    twoFactor: user.totpEnabledAt !== null,
    microsoft: user.microsoftOid !== null,
    createdAt: user.createdAt.toISOString(),
  };
}
