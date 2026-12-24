import {
  DATA_EXPORT_FORMAT,
  type DataExport,
  type DataExportProjectRef,
  type DataExportTaskRef,
  type DataExportWithheld,
  type TaskEventValue,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { recordAudit } from "../audit/audit-entry.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { fieldEntriesReadable, historyNamer } from "../tasks/history.service.js";

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());
const byTime = { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] };
/** Ids per query: far below the 32,767 parameters PostgreSQL takes at once. */
const CHUNK = 5000;

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK) {
    result.push(items.slice(start, start + CHUNK));
  }
  return result;
}

const withheld = (id: string, createdAt: Date): DataExportWithheld => ({
  id,
  createdAt: iso(createdAt),
  withheld: true,
});

/** The host of a push address: the service, without the part that reaches the device. */
function serviceOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}

/** Who started the information: the user in the app, or an admin with the command. */
export type DataExportVia = "app" | "cli";

/**
 * The information about a user's data (I6, spec 4.17). Everything is read in one
 * snapshot of the database. A task counts as readable by the same rule as every other read,
 * ProjectsService.accessibleWhere; an entry about a task beyond it keeps id and time only.
 * The answer holds references instead of whole tasks, so it needs no limit like the export.
 */
@Injectable()
export class DataExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * Collects the information and records it in the audit log (I5).
   * @returns null when there is no such account
   */
  async export(
    userId: string,
    via: DataExportVia,
    client?: ClientInfo,
    now = new Date(),
  ): Promise<DataExport | null> {
    const data = await this.prisma.$transaction((tx) => this.collect(tx, userId, now), {
      isolationLevel: "RepeatableRead",
      timeout: 120_000,
      maxWait: 10_000,
    });
    if (data === null) return null;
    await recordAudit(this.prisma, {
      kind: "DATA_EXPORTED",
      actorId: via === "app" ? userId : null,
      targetUserId: userId,
      client,
      details: { via },
    });
    return data;
  }

  /**
   * For the command on the server: the account by its address, also a blocked one.
   * @returns null when there is no account with this address
   */
  async exportByEmail(email: string, now = new Date()): Promise<DataExport | null> {
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email.trim(), mode: "insensitive" } },
      select: { id: true },
    });
    return user ? this.export(user.id, "cli", undefined, now) : null;
  }

  private async collect(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
  ): Promise<DataExport | null> {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) return null;
    const recoveryCodesLeft = user.totpEnabledAt
      ? await tx.recoveryCode.count({ where: { userId, usedAt: null } })
      : 0;
    const settings = await tx.notificationSetting.findMany({
      where: { userId },
      orderBy: { type: "asc" },
    });
    const sessions = await tx.session.findMany({ where: { userId }, ...byTime });
    const devices = await tx.pushSubscription.findMany({ where: { userId }, ...byTime });
    const teams = await tx.teamMember.findMany({
      where: { userId },
      select: { team: { select: { id: true, name: true } } },
      orderBy: { team: { name: "asc" } },
    });
    const shares = await tx.projectMember.findMany({
      where: { userId },
      select: { projectId: true, role: true },
      orderBy: { id: "asc" },
    });
    const folders = await tx.folder.findMany({
      where: { userId },
      include: { items: { select: { projectId: true }, orderBy: { projectId: "asc" } } },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const owned = await tx.project.findMany({
      where: { ownerId: userId },
      include: { _count: { select: { tasks: true } } },
      ...byTime,
    });
    const filters = await tx.savedFilter.findMany({ where: { userId }, ...byTime });
    const favorites = await tx.favorite.findMany({
      where: { userId },
      orderBy: [{ position: "asc" }, { projectId: "asc" }],
    });
    const taskTemplates = await tx.taskTemplate.findMany({ where: { ownerId: userId }, ...byTime });
    const projectTemplates = await tx.projectTemplate.findMany({
      where: { ownerId: userId },
      ...byTime,
    });
    const myDay = await tx.myDayEntry.findMany({ where: { userId }, ...byTime });
    const reminders = await tx.reminder.findMany({ where: { userId }, ...byTime });
    const notifications = await tx.notification.findMany({ where: { userId }, ...byTime });
    const aiCalls = await tx.aiCall.findMany({ where: { userId }, ...byTime });
    const tokens = await tx.apiToken.findMany({ where: { userId }, ...byTime });
    const feed = await tx.calendarFeed.findUnique({ where: { userId } });
    const passkeys = await tx.passkey.findMany({ where: { userId }, ...byTime });
    const externalCalendars = await tx.externalCalendar.findMany({ where: { userId }, ...byTime });
    const webhooks = await tx.webhook.findMany({ where: { ownerId: userId }, ...byTime });
    const audit = await tx.auditEvent.findMany({
      where: { OR: [{ actorId: userId }, { targetUserId: userId }] },
      ...byTime,
    });
    const created = await tx.task.findMany({
      where: { creatorId: userId },
      select: { id: true, createdAt: true, done: true },
      ...byTime,
    });
    const comments = await tx.comment.findMany({ where: { authorId: userId }, ...byTime });
    const notes = await tx.note.findMany({
      where: { createdById: userId },
      include: { project: { select: { id: true, name: true } } },
      ...byTime,
    });
    const approvals = await tx.approval.findMany({
      where: { OR: [{ askedById: userId }, { deciderId: userId }] },
      ...byTime,
    });
    const mentions = await tx.commentMention.findMany({
      where: { userId, comment: { authorId: { not: userId } } },
      select: { comment: { select: { id: true, createdAt: true, taskId: true } } },
      orderBy: [{ comment: { createdAt: "asc" } }, { commentId: "asc" }],
    });
    const time = await tx.timeEntry.findMany({ where: { userId }, ...byTime });
    const watching = await tx.taskWatcher.findMany({
      where: { userId },
      orderBy: [{ createdAt: "asc" }, { taskId: "asc" }],
    });
    const placements = await tx.taskPlacement.findMany({
      where: { addedById: userId },
      orderBy: [{ createdAt: "asc" }, { taskId: "asc" }, { projectId: "asc" }],
      select: { taskId: true, projectId: true, createdAt: true },
    });
    const attachments = await tx.attachment.findMany({ where: { creatorId: userId }, ...byTime });
    const relations = await tx.taskRelation.findMany({ where: { creatorId: userId }, ...byTime });
    const history = await tx.taskEvent.findMany({ where: { actorId: userId }, ...byTime });
    const formRequests = await tx.formRequest.findMany({
      where: { userId },
      select: {
        id: true,
        createdAt: true,
        taskId: true,
        form: { select: { title: true, projectId: true } },
      },
      ...byTime,
    });

    // What the user can still read: one query per chunk of ids, by the one rule of access.
    const taskIds = new Set<string>([
      ...myDay.map((entry) => entry.taskId),
      ...reminders.map((entry) => entry.taskId),
      ...notifications.flatMap((entry) => (entry.taskId ? [entry.taskId] : [])),
      ...created.map((task) => task.id),
      ...comments.map((comment) => comment.taskId),
      ...approvals.map((approval) => approval.taskId),
      ...mentions.map((mention) => mention.comment.taskId),
      ...watching.map((entry) => entry.taskId),
      ...placements.map((entry) => entry.taskId),
      ...time.map((entry) => entry.taskId),
      ...attachments.map((attachment) => attachment.taskId),
      ...relations.flatMap((relation) => [relation.fromTaskId, relation.toTaskId]),
      ...history.map((event) => event.taskId),
    ]);
    const readable = new Map<string, DataExportTaskRef>();
    const accessible = this.projects.accessibleWhere(userId);
    for (const ids of chunks([...taskIds])) {
      // Readable through its own project or a further one (A17); named by a project the user
      // sees, never by one they do not.
      const rows = await tx.task.findMany({
        where: { id: { in: ids }, ...taskVisibleWhere(userId) },
        select: {
          id: true,
          title: true,
          project: { select: { id: true, name: true } },
          placements: {
            where: { project: { ...accessible, archivedAt: null } },
            orderBy: [{ createdAt: "asc" }, { projectId: "asc" }],
            select: { project: { select: { id: true, name: true } } },
          },
        },
      });
      const homes = new Set(
        (
          await tx.project.findMany({
            where: { id: { in: rows.map((row) => row.project.id) }, ...accessible },
            select: { id: true },
          })
        ).map((project) => project.id),
      );
      for (const row of rows) {
        const project = homes.has(row.project.id) ? row.project : row.placements[0]?.project;
        if (project) readable.set(row.id, { id: row.id, title: row.title, project });
      }
    }
    // The history as its readers see it: a column of a project the user no longer sees stays
    // unnamed, as do other projects and tasks beyond the user's reach.
    const shownHistory = history.filter((event) => readable.has(event.taskId));
    const named = await historyNamer(tx, accessible, shownHistory);
    // A change of an own field only for readers of its project, as in the history (A17).
    const fieldReadable = await fieldEntriesReadable(tx, accessible, shownHistory);
    const projectIds = new Set<string>([
      ...shares.map((share) => share.projectId),
      ...favorites.map((favorite) => favorite.projectId),
      ...notifications.flatMap((entry) => (entry.projectId ? [entry.projectId] : [])),
      ...aiCalls.flatMap((call) => (call.projectId ? [call.projectId] : [])),
      ...placements.map((entry) => entry.projectId),
      ...formRequests.map((entry) => entry.form.projectId),
      ...notes.map((note) => note.projectId),
    ]);
    const visible = new Map<string, string>();
    for (const ids of chunks([...projectIds])) {
      const rows = await tx.project.findMany({
        where: { AND: [accessible, { id: { in: ids } }] },
        select: { id: true, name: true },
      });
      for (const row of rows) visible.set(row.id, row.name);
    }
    const projectRef = (id: string): DataExportProjectRef => ({
      id,
      name: visible.get(id) ?? null,
    });

    return {
      format: DATA_EXPORT_FORMAT,
      exportedAt: iso(now),
      account: {
        id: user.id,
        email: user.email,
        name: user.name,
        initials: user.initials,
        role: user.role,
        timezone: user.timezone,
        timezoneChangedAt: isoOrNull(user.timezoneChangedAt),
        mustChangePassword: user.mustChangePassword,
        disabledAt: isoOrNull(user.disabledAt),
        lockedUntil: isoOrNull(user.lockedUntil),
        failedLogins: user.failedLoginCount,
        twoFactorSince: isoOrNull(user.totpEnabledAt),
        recoveryCodesLeft,
        createdAt: iso(user.createdAt),
        updatedAt: iso(user.updatedAt),
      },
      connections: {
        microsoft:
          user.microsoftOid === null
            ? null
            : {
                id: user.microsoftOid,
                name: user.microsoftName,
                linkedAt: isoOrNull(user.microsoftLinkedAt),
              },
        // Whoever has the whole key can send tasks in this name: only its end (F6).
        mailAddress: user.mailKey === null ? null : { keyHint: user.mailKey.slice(-4) },
      },
      settings: {
        language: user.language,
        themeTemplate: user.themeTemplate,
        themeMode: user.themeMode,
        themeBackground: user.themeBackground,
        themeBlur: user.themeBlur,
        effects: user.effectsEnabled,
        sounds: user.soundsEnabled,
        afterHoursGuard: user.afterHoursGuard,
        singleKeyShortcuts: user.singleKeyShortcuts,
        aiTone: user.aiTone,
        emailMode: user.emailMode,
        weekMail: user.weekMail,
        notifications: settings.map((setting) => ({
          type: setting.type,
          inApp: setting.inApp,
          email: setting.email,
          push: setting.push,
          teams: setting.teams,
        })),
      },
      sessions: sessions.map((session) => ({
        createdAt: iso(session.createdAt),
        lastUsedAt: iso(session.lastUsedAt),
        ip: session.ip,
        userAgent: session.userAgent,
      })),
      pushDevices: devices.map((device) => ({
        label: device.label,
        service: serviceOf(device.endpoint),
        createdAt: iso(device.createdAt),
        lastSuccessAt: isoOrNull(device.lastSuccessAt),
      })),
      teams: teams.map((member) => member.team),
      shares: shares.map((share) => ({ project: projectRef(share.projectId), role: share.role })),
      folders: folders.map((folder) => ({
        id: folder.id,
        name: folder.name,
        position: folder.position,
        collapsed: folder.collapsed,
        createdAt: iso(folder.createdAt),
        projectIds: folder.items.map((item) => item.projectId),
      })),
      projects: owned.map((project) => ({
        id: project.id,
        name: project.name,
        kind: project.kind,
        visibility: project.visibility,
        parentId: project.parentId,
        color: project.color,
        tasks: project._count.tasks,
        createdAt: iso(project.createdAt),
        updatedAt: iso(project.updatedAt),
        archivedAt: isoOrNull(project.archivedAt),
        deletedAt: isoOrNull(project.deletedAt),
      })),
      savedFilters: filters.map((filter) => ({
        id: filter.id,
        name: filter.name,
        projectId: filter.projectId,
        filter: filter.filter,
        grouping: filter.grouping,
        view: filter.view,
        pinned: filter.pinned,
        createdAt: iso(filter.createdAt),
        updatedAt: iso(filter.updatedAt),
      })),
      favorites: favorites.map((favorite) => ({
        project: projectRef(favorite.projectId),
        createdAt: iso(favorite.createdAt),
      })),
      templates: [
        ...taskTemplates.map((template) => ({ ...template, kind: "TASK" as const })),
        ...projectTemplates.map((template) => ({ ...template, kind: "PROJECT" as const })),
      ].map((template) => ({
        id: template.id,
        kind: template.kind,
        name: template.name,
        visibility: template.visibility,
        content: template.content,
        createdAt: iso(template.createdAt),
        updatedAt: iso(template.updatedAt),
      })),
      myDay: myDay.map((entry) => {
        const task = readable.get(entry.taskId);
        return task
          ? {
              id: entry.id,
              createdAt: iso(entry.createdAt),
              day: entry.day.toISOString().slice(0, 10),
              start: entry.startMinute,
              minutes: entry.minutes,
              task,
            }
          : withheld(entry.id, entry.createdAt);
      }),
      reminders: reminders.map((reminder) => {
        const task = readable.get(reminder.taskId);
        return task
          ? {
              id: reminder.id,
              createdAt: iso(reminder.createdAt),
              kind: reminder.kind,
              offsetMinutes: reminder.offsetMinutes,
              remindAt: isoOrNull(reminder.remindAt),
              status: reminder.status,
              handledAt: isoOrNull(reminder.handledAt),
              task,
            }
          : withheld(reminder.id, reminder.createdAt);
      }),
      notifications: notifications.map((notification) => {
        const task = notification.taskId ? readable.get(notification.taskId) : undefined;
        const hidden =
          (notification.taskId !== null && task === undefined) ||
          (notification.taskId === null &&
            notification.projectId !== null &&
            !visible.has(notification.projectId));
        return hidden
          ? withheld(notification.id, notification.createdAt)
          : {
              id: notification.id,
              createdAt: iso(notification.createdAt),
              type: notification.type,
              title: notification.title,
              readAt: isoOrNull(notification.readAt),
              task: task ?? null,
              project: notification.projectId ? projectRef(notification.projectId) : null,
            };
      }),
      aiCalls: aiCalls.map((call) => ({
        createdAt: iso(call.createdAt),
        function: call.function,
        model: call.model,
        inputTokens: call.inputTokens,
        outputTokens: call.outputTokens,
        webSearches: call.webSearches,
        costUsd: call.costUsd.toString(),
        outcome: call.outcome,
        // Only a project the user sees now: a task seen through a further project is asked
        // about under its own one, which the user may not know (A17).
        projectId: call.projectId && visible.has(call.projectId) ? call.projectId : null,
      })),
      apiTokens: tokens.map((token) => ({
        name: token.name,
        hint: token.hint,
        readOnly: token.readOnly,
        createdAt: iso(token.createdAt),
        lastUsedAt: isoOrNull(token.lastUsedAt),
        expiresAt: iso(token.expiresAt),
      })),
      calendarFeed: feed
        ? {
            scope: feed.scope,
            createdAt: iso(feed.createdAt),
            lastFetchedAt: isoOrNull(feed.lastFetchedAt),
          }
        : null,
      passkeys: passkeys.map((passkey) => ({
        id: passkey.id,
        name: passkey.name,
        createdAt: iso(passkey.createdAt),
        lastUsedAt: isoOrNull(passkey.lastUsedAt),
      })),
      externalCalendars: externalCalendars.map((calendar) => ({
        id: calendar.id,
        name: calendar.name,
        host: calendar.host,
        createdAt: iso(calendar.createdAt),
        fetchedAt: isoOrNull(calendar.fetchedAt),
      })),
      webhooks: webhooks.map((webhook) => ({
        id: webhook.id,
        host: webhook.host,
        hint: webhook.hint,
        projectId: webhook.projectId,
        events: webhook.events,
        active: webhook.active,
        failures: webhook.failures,
        disabledAt: isoOrNull(webhook.disabledAt),
        lastSuccessAt: isoOrNull(webhook.lastSuccessAt),
        lastError: webhook.lastError,
        createdAt: iso(webhook.createdAt),
      })),
      audit: audit.map((entry) => {
        // Address and browser belong to whoever acted: an admin's stay out.
        const own = entry.actorId === null || entry.actorId === userId;
        return {
          id: entry.id,
          createdAt: iso(entry.createdAt),
          kind: entry.kind,
          role:
            entry.actorId === userId && entry.targetUserId === userId
              ? "both"
              : entry.actorId === userId
                ? "actor"
                : "target",
          ip: own ? entry.ip : null,
          userAgent: own ? entry.userAgent : null,
          details: entry.details,
        };
      }),
      tasks: created.map((row) => {
        const task = readable.get(row.id);
        return task
          ? {
              id: row.id,
              createdAt: iso(row.createdAt),
              title: task.title,
              done: row.done,
              project: task.project,
            }
          : withheld(row.id, row.createdAt);
      }),
      comments: comments.map((comment) => {
        const task = readable.get(comment.taskId);
        return task
          ? {
              id: comment.id,
              createdAt: iso(comment.createdAt),
              editedAt: isoOrNull(comment.editedAt),
              body: comment.body,
              task,
            }
          : withheld(comment.id, comment.createdAt);
      }),
      notes: notes.map((note) =>
        visible.has(note.projectId)
          ? {
              id: note.id,
              createdAt: iso(note.createdAt),
              title: note.title,
              body: note.body,
              project: note.project,
            }
          : withheld(note.id, note.createdAt),
      ),
      approvals: approvals.map((approval) => {
        const task = readable.get(approval.taskId);
        const asked = approval.askedById === userId;
        return task
          ? {
              id: approval.id,
              createdAt: iso(approval.createdAt),
              role: asked ? ("ASKED" as const) : ("DECIDER" as const),
              state: approval.state,
              text: asked ? approval.question : approval.remark,
              closedAt: isoOrNull(approval.closedAt),
              task,
            }
          : withheld(approval.id, approval.createdAt);
      }),
      mentions: mentions.map(({ comment }) => {
        const task = readable.get(comment.taskId);
        return task
          ? { id: comment.id, createdAt: iso(comment.createdAt), task }
          : withheld(comment.id, comment.createdAt);
      }),
      time: time.map((entry) => {
        const task = readable.get(entry.taskId);
        return task
          ? {
              id: entry.id,
              createdAt: iso(entry.createdAt),
              day: entry.day.toISOString().slice(0, 10),
              minutes: entry.minutes,
              note: entry.note,
              task,
            }
          : withheld(entry.id, entry.createdAt);
      }),
      // The id of a watch is its task: a watch has no id of its own.
      watching: watching.map((entry) => {
        const task = readable.get(entry.taskId);
        return task
          ? { id: entry.taskId, createdAt: iso(entry.createdAt), task }
          : withheld(entry.taskId, entry.createdAt);
      }),
      // The id of a placement is its task and its project (A17).
      placements: placements.map((entry) => {
        const task = readable.get(entry.taskId);
        const id = `${entry.taskId}:${entry.projectId}`;
        return task
          ? { id, createdAt: iso(entry.createdAt), task, project: projectRef(entry.projectId) }
          : withheld(id, entry.createdAt);
      }),
      attachments: attachments.map((attachment) => {
        const task = readable.get(attachment.taskId);
        return task
          ? {
              id: attachment.id,
              createdAt: iso(attachment.createdAt),
              kind: attachment.kind,
              name: attachment.name,
              size: attachment.size,
              contentType: attachment.contentType,
              task,
            }
          : withheld(attachment.id, attachment.createdAt);
      }),
      relations: relations.map((relation) => {
        const from = readable.get(relation.fromTaskId);
        const to = readable.get(relation.toTaskId);
        return from && to
          ? { id: relation.id, createdAt: iso(relation.createdAt), type: relation.type, from, to }
          : withheld(relation.id, relation.createdAt);
      }),
      history: history.map((event) => {
        const task = readable.get(event.taskId);
        return task && fieldReadable(event)
          ? {
              id: event.id,
              createdAt: iso(event.createdAt),
              kind: event.kind,
              field: event.field,
              before: named(event, event.before as TaskEventValue),
              after: named(event, event.after as TaskEventValue),
              task,
            }
          : withheld(event.id, event.createdAt);
      }),
      // Who sends a request mostly has no access to the project behind the form (E5).
      formRequests: formRequests.map((entry) =>
        visible.has(entry.form.projectId)
          ? {
              id: entry.id,
              createdAt: iso(entry.createdAt),
              form: { title: entry.form.title, project: projectRef(entry.form.projectId) },
              task: entry.taskId === null ? null : (readable.get(entry.taskId) ?? null),
            }
          : withheld(entry.id, entry.createdAt),
      ),
    };
  }
}
