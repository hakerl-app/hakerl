import {
  type CopyProjectRequest,
  type CreateProjectFromDraftRequest,
  type CreateProjectRequest,
  BOARD_COLUMNS,
  DEFAULT_COLUMN_NAMES,
  effectiveProjectRole,
  hasProjectRole,
  strongestRole,
  type OwnerlessProject,
  type PlacementInfo,
  type ProjectDetails,
  type ProjectInfo,
  type ProjectRole,
  type ProjectShare,
  type SetProjectSharesRequest,
  type UpdateProjectRequest,
  type UserSummary,
  INBOX_NAMES,
  isProjectColor,
  PROJECT_COPY_MAX_TASKS,
  PROJECT_LEVELS_MAX,
  type ProjectColor,
  type FieldValue,
  type CustomerInfo,
  type TaskSummary,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { languageOfUser } from "../common/user-language.js";
import { recordAudit } from "../audit/audit-entry.js";
import {
  type Carry,
  carryActions,
  carryTrigger,
  storedActions,
  storedSteps,
  storedTrigger,
} from "../automation/carry.js";
import { savedNow } from "../automation/rule-saver.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { WebhookEvents } from "../webhooks/webhook-events.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { peopleWithAccess, projectAccessibleWhere } from "./project-access.js";
import { Prisma } from "../generated/prisma/client.js";

const userSummary = { select: { id: true, name: true, initials: true } } as const;

/** The project plus the shares that concern one user (their own and those of their teams). */
function forUser(userId: string) {
  return {
    owner: userSummary,
    customer: true,
    members: {
      where: { OR: [{ userId }, { team: { members: { some: { userId } } } }] },
      select: { role: true },
    },
  } satisfies Prisma.ProjectInclude;
}

type ProjectForUser = Prisma.ProjectGetPayload<{ include: ReturnType<typeof forUser> }>;

/** An inbox stays as it is: no other name, no shares, no other owner. */
function notForInbox(project: { kind: string }): void {
  if (project.kind === "INBOX") {
    throw new ApiError(
      400,
      "INBOX_FIXED",
      "The inbox cannot be renamed, shared, handed over, copied or archived",
    );
  }
}

/**
 * @param parentId the project it lies under, when the user may see that one (C9); null shows
 *   it at the top
 */
function toProjectInfo(
  project: ProjectForUser,
  role: ProjectRole,
  parentId: string | null = null,
): ProjectInfo {
  return {
    id: project.id,
    name: project.name,
    kind: project.kind,
    visibility: project.visibility,
    defaultRole: project.defaultRole,
    owner: project.owner,
    customer: project.customer
      ? {
          id: project.customer.id,
          name: project.customer.name,
          code: project.customer.code,
          status: project.customer.status,
        }
      : null,
    role,
    archivedAt: project.archivedAt?.toISOString() ?? null,
    parentId,
    color: projectColor(project.color),
  };
}

/** The colour as stored (C15); the database holds only known names (projects_color_known). */
export function projectColor(color: string | null): ProjectColor | null {
  return isProjectColor(color) ? color : null;
}

/** The answer to a parent that cannot be: itself, a list, too deep, or in a circle. */
function invalidParent(why: string): ApiError {
  return new ApiError(400, "PROJECT_PARENT_INVALID", `This project cannot lie there: ${why}`);
}

/**
 * The answer to a circle or a tree too deep. The tree may hold projects the user does not
 * see, so it does not say which of the two it is (SPEC 4.10: nothing about a hidden parent).
 */
const outOfTree = () => invalidParent("not under one of its own, and at most three levels deep");

/** A further project of a task as one reader sees it (A17). */
export interface SeenPlacement {
  readonly info: PlacementInfo;
  /** The column and place of the task on that project's board. */
  readonly columnId: string;
  readonly position: number;
  /** The customer of that project, for a task without one of its own. */
  readonly customer: CustomerInfo | null;
}

/**
 * Projects with owner, visibility and shares (D1, D2, D11; spec 4.1).
 *
 * Every read goes through `accessibleWhere` or `load`, so a project the user has no role in
 * behaves exactly like a project that does not exist (404). System admins get no extra access.
 *
 * An archived project (C5) can only be read, by everybody who has access, the owner included:
 * `role` caps every role at "Nur lesen", so every feature that asks for a role refuses to
 * change anything. The owner alone restores it.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly webhooks: WebhookEvents,
  ) {}

  /**
   * Tells the people who can see the project now and could not before that they were added
   * to it (spec 7). A project that is open to everybody (visibility Team) adds nobody
   * in person: nobody is told.
   *
   * @param before the ids of the people who had access before the change
   * @param except somebody who did it but is not named as the actor, and is not told either
   * @returns the ids of the people who were told, for the live event after the commit (D6)
   */
  private async tellAdded(
    tx: Prisma.TransactionClient,
    projectId: string,
    before: ReadonlySet<string>,
    actorId: string | null,
    except: string | null = null,
  ): Promise<string[]> {
    const project = await tx.project.findFirst({
      where: { id: projectId },
      select: { name: true, visibility: true },
    });
    if (!project || project.visibility === "TEAM") return [];
    const now = await this.peopleWithAccess(projectId, tx);
    return this.notifications.notify(tx, {
      type: "PROJECT_ADDED",
      recipients: now.map((person) => person.id).filter((id) => !before.has(id) && id !== except),
      actorId,
      projectId,
      title: project.name,
    });
  }

  /** The ids of the people who have access to the project right now. */
  private async accessIds(projectId: string): Promise<Set<string>> {
    return new Set((await this.peopleWithAccess(projectId)).map((person) => person.id));
  }

  /**
   * Filter for "projects this user can see". Other features (tasks, search, export, AI) must
   * build on this filter so that they never return content from inaccessible projects.
   */
  accessibleWhere(userId: string): Prisma.ProjectWhereInput {
    return projectAccessibleWhere(userId);
  }

  /**
   * Filter for "projects whose tasks belong to the user's daily work": the visible ones that
   * are not archived. The views across projects, "Mein Tag", the search and the folders of
   * the sidebar build on it.
   */
  activeWhere(userId: string): Prisma.ProjectWhereInput {
    return { ...this.accessibleWhere(userId), archivedAt: null };
  }

  /**
   * Filter for "tasks of the user's daily work" (A17): their home project or a further project
   * they stand in is visible to the user and not archived. To be added with `...` to a filter
   * of tasks; it brings its own AND, so the filter keeps an OR of its own.
   */
  taskActiveWhere(userId: string): Prisma.TaskWhereInput {
    const active = this.activeWhere(userId);
    return {
      AND: [{ OR: [{ project: active }, { placements: { some: { project: active } } }] }],
    };
  }

  /**
   * The further projects of these tasks (A17) that the user sees and that are not archived, in
   * the order they were added, each with the task's column and place there and the customer
   * of that project. Projects the user does not see are left out entirely.
   * @param archivedToo a project counted even while archived: the board the user looks at
   */
  async placementsSeen(
    userId: string,
    taskIds: readonly string[],
    archivedToo?: string,
  ): Promise<Map<string, SeenPlacement[]>> {
    const byTask = new Map<string, SeenPlacement[]>();
    if (taskIds.length === 0) return byTask;
    const rows = await this.prisma.taskPlacement.findMany({
      where: {
        taskId: { in: [...taskIds] },
        project:
          archivedToo === undefined
            ? this.activeWhere(userId)
            : {
                OR: [
                  this.activeWhere(userId),
                  { id: archivedToo, ...this.accessibleWhere(userId) },
                ],
              },
      },
      select: {
        taskId: true,
        columnId: true,
        position: true,
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            customer: { select: { id: true, name: true, code: true, status: true } },
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { projectId: "asc" }],
    });
    for (const { taskId, columnId, position, project } of rows) {
      const list = byTask.get(taskId) ?? [];
      list.push({
        info: {
          id: project.id,
          name: project.name,
          color: isProjectColor(project.color) ? project.color : null,
        },
        columnId,
        position,
        customer: project.customer,
      });
      byTask.set(taskId, list);
    }
    return byTask;
  }

  /** The further projects of these tasks (A17) that the user sees, as names and colours. */
  async furtherProjects(
    userId: string,
    taskIds: readonly string[],
  ): Promise<Map<string, PlacementInfo[]>> {
    const seen = await this.placementsSeen(userId, taskIds);
    return new Map([...seen].map(([taskId, list]) => [taskId, list.map((entry) => entry.info)]));
  }

  /**
   * Tasks as one reader sees them (A17). Values of fields only of projects the reader sees.
   * A task whose own project the reader sees keeps it and names its further projects in
   * `alsoIn`. Any other task stands for the reader in a further project instead (`here` if it
   * is one, even while archived, else the first): its id, its column and place there, and, without a customer of
   * its own, the customer of that project. A task the reader sees in no project is left out.
   * @param activeHomes count the own project only while it is not archived (the views across
   *   projects); otherwise an archived own project still counts (its board, the task itself)
   */
  async seenBy<T extends TaskSummary>(
    userId: string,
    tasks: readonly T[],
    options: { readonly here?: string; readonly activeHomes?: boolean } = {},
  ): Promise<T[]> {
    if (tasks.length === 0) return [];
    const shown = await this.visibleFields(userId, tasks);
    const [placements, homes] = await Promise.all([
      // The board looked at counts even while archived: its cards stand in its columns there.
      this.placementsSeen(
        userId,
        shown.map((task) => task.id),
        options.here,
      ),
      this.prisma.project.findMany({
        where: {
          id: { in: [...new Set(shown.map((task) => task.projectId))] },
          ...(options.activeHomes ? this.activeWhere(userId) : this.accessibleWhere(userId)),
        },
        select: { id: true },
      }),
    ]);
    const seenHomes = new Set(homes.map((project) => project.id));
    const elsewhere = shown.filter((task) => !seenHomes.has(task.projectId));
    // The customer of the task itself: the inherited one belongs to the own project.
    const own = new Map(
      elsewhere.length === 0
        ? []
        : (
            await this.prisma.task.findMany({
              where: { id: { in: elsewhere.map((task) => task.id) } },
              select: {
                id: true,
                customer: { select: { id: true, name: true, code: true, status: true } },
              },
            })
          ).map((row) => [row.id, row.customer]),
    );
    return shown.flatMap((task) => {
      const further = placements.get(task.id) ?? [];
      if (seenHomes.has(task.projectId)) {
        return [
          further.length > 0 ? { ...task, alsoIn: further.map((entry) => entry.info) } : task,
        ];
      }
      const place = further.find((entry) => entry.info.id === options.here) ?? further[0];
      if (!place) return [];
      const rest = further.filter((entry) => entry !== place).map((entry) => entry.info);
      const moved: T = {
        ...task,
        projectId: place.info.id,
        columnId: place.columnId,
        position: place.position,
        customer: own.get(task.id) ?? place.customer ?? null,
        alsoIn: rest,
      };
      if (rest.length === 0) delete (moved as { alsoIn?: unknown }).alsoIn;
      return [moved];
    });
  }

  /**
   * The values of own fields (A15) only of projects the user sees (A17): a task in a further
   * project never shows the reader of that project the fields of its own one.
   */
  async visibleFields<T extends { readonly fields?: Readonly<Record<string, FieldValue>> }>(
    userId: string,
    tasks: readonly T[],
  ): Promise<T[]> {
    const fieldIds = [...new Set(tasks.flatMap((task) => Object.keys(task.fields ?? {})))];
    if (fieldIds.length === 0) return [...tasks];
    const fields = await this.prisma.projectField.findMany({
      where: { id: { in: fieldIds } },
      select: { id: true, projectId: true },
    });
    const seen = new Set(
      (
        await this.prisma.project.findMany({
          where: {
            id: { in: [...new Set(fields.map((field) => field.projectId))] },
            ...this.accessibleWhere(userId),
          },
          select: { id: true },
        })
      ).map((project) => project.id),
    );
    const allowed = new Set(
      fields.filter((field) => seen.has(field.projectId)).map((field) => field.id),
    );
    return tasks.map((task) => {
      const values = Object.entries(task.fields ?? {});
      const kept = values.filter(([id]) => allowed.has(id));
      return kept.length === values.length ? task : { ...task, fields: Object.fromEntries(kept) };
    });
  }

  /**
   * The user's role in a project, or null when there is none (or no such project). In an
   * archived project that is "Nur lesen" at most.
   */
  async roleOf(userId: string, projectId: string): Promise<ProjectRole | null> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: forUser(userId),
    });
    return project ? this.role(project, userId) : null;
  }

  /** True for an archived project (C5). Says nothing about access. */
  async isArchived(projectId: string): Promise<boolean> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { archivedAt: true },
    });
    return project?.archivedAt != null;
  }

  /** The role the shares give, whether the project is archived or not. */
  private grantedRole(project: ProjectForUser, userId: string): ProjectRole | null {
    return effectiveProjectRole(
      project,
      userId,
      project.members.map((member) => member.role),
    );
  }

  /** The role that counts: the granted one, in an archived project "Nur lesen" at most. */
  private role(project: ProjectForUser, userId: string): ProjectRole | null {
    const granted = this.grantedRole(project, userId);
    return granted && project.archivedAt ? "READ" : granted;
  }

  /**
   * For features inside a project (tasks, comments, attachments): insists on a minimum role and
   * returns the user's role. No access at all reads as "not found".
   * @param notFound text of the 404 answer, for features that reach the project through one
   *   of its parts (a task, a column)
   */
  async requireRole(
    userId: string,
    projectId: string,
    minimum: ProjectRole,
    notFound?: string,
  ): Promise<ProjectRole> {
    return (await this.load(userId, projectId, minimum, notFound)).role;
  }

  /**
   * The user's role at a task (A17, spec 4.19): the strongest of their roles in its
   * home project and in the further projects it stands in that are not archived. No role
   * anywhere reads as "not found". What the role in an archived home project would allow but
   * the archive forbids is refused with its own code, as for the project itself.
   * @returns the role, and the role in the home project (null without one there)
   */
  async requireTaskRole(
    userId: string,
    homeProjectId: string,
    furtherProjectIds: readonly string[],
    minimum: ProjectRole,
    notFound = "Task not found",
  ): Promise<{ role: ProjectRole; homeRole: ProjectRole | null; homeGranted: ProjectRole | null }> {
    const projects = await this.prisma.project.findMany({
      where: { id: { in: [homeProjectId, ...furtherProjectIds] }, deletedAt: null },
      include: forUser(userId),
    });
    const home = projects.find((project) => project.id === homeProjectId);
    // A task of a deleted project is gone with it, wherever else it stood.
    if (!home) throw new ApiError(404, "NOT_FOUND", notFound);
    const homeRole = this.role(home, userId);
    const further = projects
      .filter((project) => project.id !== homeProjectId && project.archivedAt === null)
      .map((project) => this.role(project, userId))
      .filter((role): role is ProjectRole => role !== null);
    const role = strongestRole([...(homeRole ? [homeRole] : []), ...further]);
    if (!role) throw new ApiError(404, "NOT_FOUND", notFound);
    const homeGranted = this.grantedRole(home, userId);
    if (!hasProjectRole(role, minimum)) {
      if (hasProjectRole(homeGranted, minimum)) {
        throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
      }
      throw new ApiError(403, "FORBIDDEN", "Your role in this project does not allow that");
    }
    return { role, homeRole, homeGranted };
  }

  /**
   * Loads a project and insists on a minimum role. No access at all reads as "not found". What
   * the user's role would allow but the archive forbids is refused with its own code.
   */
  private async load(
    userId: string,
    projectId: string,
    minimum: ProjectRole,
    notFound = "Project not found",
  ): Promise<{ project: ProjectForUser; role: ProjectRole }> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: forUser(userId),
    });
    const role = project ? this.role(project, userId) : null;
    if (!project || !role) {
      throw new ApiError(404, "NOT_FOUND", notFound);
    }
    if (!hasProjectRole(role, minimum)) {
      if (hasProjectRole(this.grantedRole(project, userId), minimum)) {
        throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
      }
      throw new ApiError(403, "FORBIDDEN", "Your role in this project does not allow that");
    }
    return { project, role };
  }

  /**
   * Loads a project for its owner, archived or not: archiving and restoring are the owner's
   * decision. Others with access are refused; without access the project does not exist.
   */
  private async loadAsOwner(userId: string, projectId: string): Promise<ProjectForUser> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: forUser(userId),
    });
    const granted = project ? this.grantedRole(project, userId) : null;
    if (!project || !granted) throw new ApiError(404, "NOT_FOUND", "Project not found");
    if (granted !== "OWNER") {
      throw new ApiError(403, "FORBIDDEN", "Only the owner archives and restores a project");
    }
    return project;
  }

  /**
   * The projects and lists the user can see, by name: the active ones, or the archived ones
   * (C5). The user's inbox is not a project in this sense; features that need it too (the
   * views across projects) ask for it.
   */
  async list(
    userId: string,
    options: { inbox?: boolean; archived?: boolean } = {},
  ): Promise<ProjectInfo[]> {
    const projects = await this.prisma.project.findMany({
      where: {
        ...this.accessibleWhere(userId),
        archivedAt: options.archived ? { not: null } : null,
        ...(options.inbox ? {} : { kind: { not: "INBOX" } }),
      },
      include: forUser(userId),
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const parents = await this.visibleParents(
      userId,
      projects.flatMap((project) => (project.parentId ? [project.parentId] : [])),
    );
    return projects.flatMap((project) => {
      const role = this.role(project, userId);
      const parentId = project.parentId && parents.has(project.parentId) ? project.parentId : null;
      return role ? [toProjectInfo(project, role, parentId)] : [];
    });
  }

  /**
   * Which of these projects the user can see: a parent is only named to who sees it (C9).
   */
  private async visibleParents(userId: string, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const seen = await this.prisma.project.findMany({
      where: { id: { in: [...new Set(ids)] }, ...this.accessibleWhere(userId) },
      select: { id: true },
    });
    return new Set(seen.map((project) => project.id));
  }

  /** The parent of a project as this user may know it. */
  private async parentFor(userId: string, parentId: string | null): Promise<string | null> {
    if (parentId === null) return null;
    return (await this.visibleParents(userId, [parentId])).has(parentId) ? parentId : null;
  }

  /**
   * The user's inbox (B3): their personal list for tasks without a project. It is created the
   * first time it is asked for. Two requests at once end up with the same inbox: the database
   * allows one per user.
   */
  async inbox(userId: string): Promise<ProjectInfo> {
    const own = { ownerId: userId, kind: "INBOX" as const, deletedAt: null };
    const existing = await this.prisma.project.findFirst({ where: own, include: forUser(userId) });
    if (existing) return toProjectInfo(existing, "OWNER");
    const language = await languageOfUser(this.prisma, userId);
    try {
      const created = await this.prisma.project.create({
        data: {
          name: INBOX_NAMES[language],
          kind: "INBOX",
          visibility: "PRIVATE",
          ownerId: userId,
          columns: { create: { name: DEFAULT_COLUMN_NAMES[language], position: 0 } },
        },
        include: forUser(userId),
      });
      // A new list in the owner's other tabs (D6).
      this.live.projects([userId]);
      return toProjectInfo(created, "OWNER");
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
        throw error;
      }
      const winner = await this.prisma.project.findFirstOrThrow({
        where: own,
        include: forUser(userId),
      });
      return toProjectInfo(winner, "OWNER");
    }
  }

  async get(userId: string, projectId: string): Promise<ProjectDetails> {
    const { project, role } = await this.load(userId, projectId, "READ");
    const members = await this.prisma.projectMember.findMany({
      where: { projectId },
      include: {
        user: { select: { id: true, name: true } },
        team: { select: { id: true, name: true } },
      },
    });
    const shares = members
      .flatMap((member): ProjectShare[] => {
        if (member.user) return [{ type: "user", ...member.user, role: member.role }];
        if (member.team) return [{ type: "team", ...member.team, role: member.role }];
        return [];
      })
      .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, "de"));
    return {
      ...toProjectInfo(project, role, await this.parentFor(userId, project.parentId)),
      shares,
    };
  }

  /**
   * The active users who have a role in the project: the owner, people it is shared with,
   * members of teams it is shared with and, for visibility Team, everybody. Only they can be
   * assigned to its tasks (spec 4.1). The rule is written down in project-access.ts.
   */
  async peopleWithAccess(
    projectId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<UserSummary[]> {
    return peopleWithAccess(db, projectId);
  }

  /** A project the user owns, as the list shows it: for the answer after making one. */
  async ownedInfo(userId: string, projectId: string): Promise<ProjectInfo> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: forUser(userId),
    });
    return toProjectInfo(project, "OWNER");
  }

  /**
   * The customer a task without one of its own inherits, as this user sees it (C16, A17):
   * that of its own project when they see that, else that of the first further project they
   * see.
   */
  async inheritedCustomerId(
    userId: string,
    task: { readonly id: string; readonly projectId: string },
  ): Promise<string | null> {
    const home = await this.prisma.project.findFirst({
      where: { id: task.projectId, ...this.accessibleWhere(userId) },
      select: { customerId: true },
    });
    if (home) return home.customerId;
    return (await this.placementsSeen(userId, [task.id])).get(task.id)?.[0]?.customer?.id ?? null;
  }

  /**
   * People with access to any project of a task (A17): its own and the further ones that are
   * not archived. They can be assigned to it and mentioned in its comments.
   */
  async peopleOfTask(taskId: string): Promise<UserSummary[]> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        projectId: true,
        placements: {
          where: { project: { deletedAt: null, archivedAt: null } },
          select: { projectId: true },
        },
      },
    });
    if (!task) return [];
    const people = new Map<string, UserSummary>();
    for (const projectId of [task.projectId, ...task.placements.map((entry) => entry.projectId)]) {
      for (const person of await this.peopleWithAccess(projectId)) people.set(person.id, person);
    }
    return [...people.values()].sort(
      (a, b) => a.name.localeCompare(b.name, "de") || a.id.localeCompare(b.id),
    );
  }

  /** People who can be assigned to tasks of the project; needs any role in it. */
  async people(userId: string, projectId: string): Promise<UserSummary[]> {
    await this.load(userId, projectId, "READ");
    return this.peopleWithAccess(projectId);
  }

  /** Throws unless the customer exists and is active (archived ones cannot be chosen anew). */
  async requireActiveCustomer(customerId: string): Promise<void> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { status: true },
    });
    if (!customer) throw new ApiError(400, "UNKNOWN_CUSTOMER", "Customer does not exist");
    if (customer.status !== "ACTIVE") {
      throw new ApiError(400, "CUSTOMER_ARCHIVED", "Archived customers cannot be chosen");
    }
  }

  /** The creator becomes the owner. */
  async create(userId: string, input: CreateProjectRequest): Promise<ProjectInfo> {
    if (input.customerId) await this.requireActiveCustomer(input.customerId);
    const language = await languageOfUser(this.prisma, userId);
    const project = await this.prisma.$transaction(async (tx) => {
      const made = await tx.project.create({
        data: {
          name: input.name,
          visibility: input.visibility,
          defaultRole: input.defaultRole,
          ownerId: userId,
          customerId: input.customerId,
          kind: input.kind,
          color: input.color,
          // A project starts as a board with three columns, the last one its done column (U6,
          // spec 4.4). A list has one column and no done column.
          columns: {
            create:
              input.kind === "PROJECT"
                ? BOARD_COLUMNS[language].map((name, position) => ({
                    name,
                    position,
                    isDone: position === BOARD_COLUMNS[language].length - 1,
                  }))
                : [{ name: DEFAULT_COLUMN_NAMES[language], position: 0 }],
          },
        },
        include: forUser(userId),
      });
      // Webhooks of "all projects" hear of it (F5).
      await this.webhooks.projectCreated(tx, made.id, userId);
      return made;
    });
    // The owner, or for visibility Team everybody, has a new entry in the sidebar (D6).
    this.live.projects(await this.live.accessOf(project.id));
    return toProjectInfo(project, "OWNER");
  }

  /**
   * Creates a project from a draft (K2, K5): a board with the given columns, the last one
   * its done column, and the tasks with their dates and checklist items, all in one step:
   * either the whole project is there, or nothing is. A milestone of the draft becomes a
   * milestone (C14).
   */
  async createFromDraft(
    userId: string,
    draft: CreateProjectFromDraftRequest,
  ): Promise<ProjectInfo> {
    if (draft.customerId) await this.requireActiveCustomer(draft.customerId);
    const projectId = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          name: draft.name,
          kind: "PROJECT",
          visibility: draft.visibility,
          ownerId: userId,
          customerId: draft.customerId,
        },
        select: { id: true },
      });
      // One event for the whole project, not one per task (F5).
      await this.webhooks.projectCreated(tx, project.id, userId);
      const columns = await tx.column.createManyAndReturn({
        data: draft.columns.map((name, position) => ({
          projectId: project.id,
          name,
          position,
          isDone: position === draft.columns.length - 1,
        })),
        select: { id: true, position: true },
      });
      const columnAt = new Map(columns.map((column) => [column.position, column.id]));
      // Places are counted per column, in the order of the draft.
      const places = new Map<number, number>();
      const planned = draft.tasks.map((task) => {
        const position = places.get(task.column) ?? 0;
        places.set(task.column, position + 1);
        return { task, columnId: columnAt.get(task.column) ?? "", position };
      });
      const created = await tx.task.createManyAndReturn({
        data: planned.map(({ task, columnId, position }) => ({
          projectId: project.id,
          columnId,
          position,
          title: task.title,
          description: task.description,
          creatorId: userId,
          dueDate: task.due === null ? null : new Date(`${task.due}T00:00:00.000Z`),
          milestone: task.milestone,
        })),
        select: { id: true, columnId: true, position: true },
      });
      // Every new task starts its history (A12).
      await tx.taskEvent.createMany({
        data: created.map((row) => ({
          taskId: row.id,
          projectId: project.id,
          actorId: userId,
          kind: "CREATED" as const,
        })),
      });
      const idAt = new Map(created.map((row) => [`${row.columnId}:${row.position}`, row.id]));
      const tasks = planned.map(({ task, columnId, position }) => ({
        task,
        id: idAt.get(`${columnId}:${position}`) ?? "",
      }));
      await tx.subtask.createMany({
        data: tasks.flatMap(({ task, id }) =>
          task.subtasks.map((title, position) => ({ taskId: id, title, position })),
        ),
      });
      return project.id;
    });
    this.live.projects(await this.live.accessOf(projectId));
    const created = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: forUser(userId),
    });
    return toProjectInfo(created, "OWNER");
  }

  /**
   * Name, customer and colour need "Bearbeiten"; visibility and default role are the owner's
   * decision.
   */
  async update(
    userId: string,
    projectId: string,
    changes: UpdateProjectRequest,
    client: ClientInfo = {},
  ): Promise<ProjectInfo> {
    const ownerOnly =
      changes.visibility !== undefined ||
      changes.defaultRole !== undefined ||
      changes.parentId !== undefined;
    const { project, role } = await this.load(userId, projectId, ownerOnly ? "OWNER" : "EDIT");
    notForInbox(project);
    // An archived customer stays on the project but cannot be newly chosen (spec 4.5).
    if (changes.customerId && changes.customerId !== project.customerId) {
      await this.requireActiveCustomer(changes.customerId);
    }
    const data: Prisma.ProjectUncheckedUpdateInput = {};
    if (changes.name !== undefined) data.name = changes.name;
    if (changes.visibility !== undefined) data.visibility = changes.visibility;
    if (changes.defaultRole !== undefined) data.defaultRole = changes.defaultRole;
    if (changes.customerId !== undefined) data.customerId = changes.customerId;
    if (changes.color !== undefined) data.color = changes.color;
    if (changes.parentId) await this.requireParentCandidate(userId, changes.parentId);
    // The visibility decides who has access: tell those before and those after (D6).
    const before = await this.live.accessOf(projectId);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (changes.parentId !== undefined) {
        // One change of the tree at a time: two at once could close a circle.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:project-tree'))`;
        if (changes.parentId !== null) await checkPlace(tx, projectId, changes.parentId);
        data.parentId = changes.parentId;
      }
      if (changes.visibility !== undefined && changes.visibility !== project.visibility) {
        await recordAudit(tx, {
          kind: "PROJECT_VISIBILITY",
          actorId: userId,
          projectId,
          client,
          details: { visibility: changes.visibility },
        });
      }
      return tx.project.update({ where: { id: projectId }, data, include: forUser(userId) });
    });
    this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
    // Cards without a customer of their own show the project's (C16).
    if (changes.customerId !== undefined && changes.customerId !== project.customerId) {
      this.live.project(projectId);
    }
    return toProjectInfo(updated, role, await this.parentFor(userId, updated.parentId));
  }

  /**
   * A project another one may lie under (C9): one the user may change, with a board. No access
   * reads as "not found", as everywhere.
   */
  private async requireParentCandidate(userId: string, parentId: string): Promise<void> {
    const { project } = await this.load(userId, parentId, "EDIT");
    if (project.kind !== "PROJECT") throw invalidParent("only a project with a board holds others");
  }

  /**
   * Puts the project aside (C5). From then on everybody with access reads it and nobody
   * changes it; it leaves the sidebar, the views across projects and the search.
   */
  async archive(
    userId: string,
    projectId: string,
    now = new Date(),
    client: ClientInfo = {},
  ): Promise<ProjectDetails> {
    const project = await this.loadAsOwner(userId, projectId);
    notForInbox(project);
    // It leaves the sidebar of everybody with access (D6).
    const before = await this.live.accessOf(projectId);
    // Archiving twice keeps the first moment.
    const count = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.project.updateMany({
        where: { id: projectId, archivedAt: null },
        data: { archivedAt: now },
      });
      if (changed.count > 0) {
        await recordAudit(tx, { kind: "PROJECT_ARCHIVED", actorId: userId, projectId, client });
      }
      return changed.count;
    });
    if (count > 0) this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
    return this.get(userId, projectId);
  }

  /**
   * Brings an archived project back, with everything as it was. That holds for its trash too:
   * while the project was archived nobody could look at the trash or take a task out of it,
   * so the 30 days of its tasks stood still (TrashService.purgeExpired skips archived
   * projects). Here their dates move on by the time in the archive, and the days go on from
   * where they stopped.
   */
  async restore(
    userId: string,
    projectId: string,
    now = new Date(),
    client: ClientInfo = {},
  ): Promise<ProjectDetails> {
    await this.loadAsOwner(userId, projectId);
    const before = await this.live.accessOf(projectId);
    const restored = await this.prisma.$transaction(async (tx): Promise<boolean> => {
      // The row decides: of two requests at once only one finds the project archived.
      const [row] = await tx.$queryRaw<{ archived_at: Date | null }[]>`
        SELECT archived_at FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      if (!row?.archived_at) return false;
      const pausedMs = Math.max(0, now.getTime() - row.archived_at.getTime());
      await tx.$executeRaw`
        UPDATE tasks
        SET deleted_at = deleted_at + (${pausedMs}::double precision * interval '1 millisecond')
        WHERE project_id = ${projectId}::uuid AND deleted_at IS NOT NULL`;
      await tx.$executeRaw`
        UPDATE notes
        SET deleted_at = deleted_at + (${pausedMs}::double precision * interval '1 millisecond')
        WHERE project_id = ${projectId}::uuid AND deleted_at IS NOT NULL`;
      await tx.project.update({ where: { id: projectId }, data: { archivedAt: null } });
      await recordAudit(tx, { kind: "PROJECT_UNARCHIVED", actorId: userId, projectId, client });
      return true;
    });
    if (restored) {
      this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
      // The dates in its trash moved on.
      this.live.project(projectId);
    }
    return this.get(userId, projectId);
  }

  /**
   * Copies a project or list (C5), also an archived one: the way to keep a template. Who can
   * read the original may copy it and owns the copy.
   *
   * Taken along: kind, customer, columns, and every task that is neither in the trash nor in
   * the archive, with title, description, priority, labels, its own customer, checklist and
   * place. Every task starts open, the checklist unchecked. Due dates and repetitions come
   * along on request; so do visibility, shares and the responsible people. Left behind:
   * comments, files, reminders, stars, "Mein Tag". A customer that is archived by now is not
   * chosen anew (spec 4.5).
   */
  async copy(userId: string, projectId: string, input: CopyProjectRequest): Promise<ProjectInfo> {
    const { project: source } = await this.load(userId, projectId, "READ");
    notForInbox(source);
    const { copyId, told } = await this.prisma.$transaction(
      async (tx): Promise<{ copyId: string; told: string[] }> => {
        // The original is read in the same transaction, while its board holds still: a
        // column deleted between two reads would leave tasks without a column in the copy.
        // The lock is shared, so several copies can be made at once.
        await tx.$queryRaw`SELECT 1 FROM projects WHERE id = ${projectId}::uuid FOR SHARE`;
        const columns = await tx.column.findMany({
          where: { projectId },
          orderBy: [{ position: "asc" }, { id: "asc" }],
        });
        const tasks = await tx.task.findMany({
          where: { projectId, deletedAt: null, archivedAt: null },
          orderBy: [{ position: "asc" }, { id: "asc" }],
          take: PROJECT_COPY_MAX_TASKS + 1,
          include: {
            subtasks: { orderBy: [{ position: "asc" }, { id: "asc" }] },
            labels: { select: { labelId: true } },
            assignees: { select: { userId: true } },
            fieldValues: true,
          },
        });
        if (tasks.length > PROJECT_COPY_MAX_TASKS) {
          throw new ApiError(
            400,
            "PROJECT_TOO_LARGE",
            `A project with more than ${PROJECT_COPY_MAX_TASKS} tasks cannot be copied`,
          );
        }
        const shares = input.people
          ? await tx.projectMember.findMany({ where: { projectId } })
          : [];
        const activeCustomers = await tx.customer.findMany({
          where: { status: "ACTIVE" },
          select: { id: true },
        });
        const active = new Set(activeCustomers.map((customer) => customer.id));
        const stillActive = (customerId: string | null) =>
          customerId !== null && active.has(customerId) ? customerId : null;

        const copy = await tx.project.create({
          data: {
            name: input.name,
            kind: source.kind,
            visibility: input.people ? source.visibility : "PRIVATE",
            defaultRole: source.defaultRole,
            ownerId: userId,
            customerId: stillActive(source.customerId),
            color: source.color,
            // What was switched off for the original stays off for its texts in the copy (K6).
            aiEnabled: source.aiEnabled,
          },
          select: { id: true },
        });
        // One event for the copy, not one per task (F5).
        await this.webhooks.projectCreated(tx, copy.id, userId);
        // Who had access keeps it with the same role; the owner of the original gets
        // "Bearbeiten", like after handing a project over. The new owner needs no share.
        const members = [
          ...shares.filter((share) => share.userId !== userId),
          ...(input.people && source.ownerId !== userId
            ? [{ userId: source.ownerId, teamId: null, role: "EDIT" as const }]
            : []),
        ];
        const seen = new Set<string>();
        await tx.projectMember.createMany({
          data: members.flatMap((member) => {
            const key = member.userId ?? member.teamId ?? "";
            if (seen.has(key)) return [];
            seen.add(key);
            return [
              {
                projectId: copy.id,
                userId: member.userId,
                teamId: member.teamId,
                role: member.role,
              },
            ];
          }),
        });
        // Who comes along into the copy is told that there is a new project for them.
        const added = await this.tellAdded(tx, copy.id, new Set(), userId);

        const newColumns = await tx.column.createManyAndReturn({
          data: columns.map((column, position) => ({
            projectId: copy.id,
            name: column.name,
            position,
            // The done column stays the done column (C11), a limit stays (C13).
            isDone: column.isDone,
            wipLimit: column.wipLimit,
          })),
          select: { id: true, position: true },
        });
        const columnAt = new Map(newColumns.map((column) => [column.position, column.id]));
        const columnOf = new Map(
          columns.map((column, position) => [column.id, columnAt.get(position) ?? ""]),
        );

        // Places are counted anew per column, so every copied task has a place of its own
        // and can be told apart in the answer of the database.
        // Every task of the copy starts open, so none starts in the done column: what lay
        // there goes to the end of the first other column, behind its own tasks.
        const doneSource = columns.find((column) => column.isDone)?.id;
        const firstOther = columns.find((column) => !column.isDone)?.id;
        const fromDone = (task: { columnId: string }) =>
          doneSource !== undefined && firstOther !== undefined && task.columnId === doneSource;
        const ordered = [
          ...tasks.filter((task) => !fromDone(task)),
          ...tasks.filter((task) => fromDone(task)),
        ];
        const places = new Map<string, number>();
        const planned = ordered.map((task) => {
          const columnId =
            columnOf.get(fromDone(task) ? (firstOther ?? task.columnId) : task.columnId) ?? "";
          const position = places.get(columnId) ?? 0;
          places.set(columnId, position + 1);
          return { task, columnId, position };
        });
        const created = await tx.task.createManyAndReturn({
          data: planned.map(({ task, columnId, position }) => ({
            projectId: copy.id,
            columnId,
            position,
            title: task.title,
            description: task.description,
            priority: task.priority,
            milestone: task.milestone,
            // The estimate goes along; the time spent stays with the original (A16).
            estimateMinutes: task.estimateMinutes,
            customerId: stillActive(task.customerId),
            creatorId: userId,
            ...(input.dueDates
              ? {
                  dueDate: task.dueDate,
                  dueAt: task.dueAt,
                  startDate: task.startDate,
                  deadline: task.deadline,
                  recurrence: task.recurrence ?? Prisma.DbNull,
                }
              : {}),
          })),
          select: { id: true, columnId: true, position: true },
        });
        // Every copied task starts a history of its own (A12).
        await tx.taskEvent.createMany({
          data: created.map((row) => ({
            taskId: row.id,
            projectId: copy.id,
            actorId: userId,
            kind: "CREATED" as const,
          })),
        });
        const idAt = new Map(created.map((row) => [`${row.columnId}:${row.position}`, row.id]));
        const copies = planned.map(({ task, columnId, position }) => ({
          task,
          id: idAt.get(`${columnId}:${position}`) ?? "",
        }));

        await tx.subtask.createMany({
          data: copies.flatMap(({ task, id }) =>
            task.subtasks.map((subtask, position) => ({
              taskId: id,
              title: subtask.title,
              minutes: subtask.minutes,
              position,
            })),
          ),
        });
        await tx.taskLabel.createMany({
          data: copies.flatMap(({ task, id }) =>
            task.labels.map((label) => ({ taskId: id, labelId: label.labelId })),
          ),
        });
        // Own fields (A15) with their values; a value of a choice keeps its id in the copy.
        const fields = await tx.projectField.findMany({ where: { projectId } });
        const newFields = await tx.projectField.createManyAndReturn({
          data: fields.map((field) => ({
            projectId: copy.id,
            name: field.name,
            kind: field.kind,
            position: field.position,
            options: field.options ?? [],
          })),
          select: { id: true, name: true },
        });
        // The name is unique in a project: it finds the copy of each field.
        const fieldOf = new Map(
          fields.map((field) => [
            field.id,
            newFields.find((entry) => entry.name === field.name)?.id ?? "",
          ]),
        );
        await tx.taskFieldValue.createMany({
          // Values of fields of this project only: those of further projects stay with the
          // original, which alone stands in them (A17).
          data: copies.flatMap(({ task, id }) =>
            task.fieldValues.flatMap((value) => {
              const fieldId = fieldOf.get(value.fieldId);
              return fieldId
                ? [
                    {
                      taskId: id,
                      fieldId,
                      text: value.text,
                      number: value.number,
                      date: value.date,
                      optionId: value.optionId,
                    },
                  ]
                : [];
            }),
          ),
        });
        // The notes (C19) come along, without their links to the tasks of the original.
        const notes = await tx.note.findMany({
          where: { projectId, deletedAt: null },
          select: { title: true, body: true },
        });
        await tx.note.createMany({
          data: notes.map((note) => ({
            ...note,
            projectId: copy.id,
            createdById: userId,
            updatedById: userId,
          })),
        });
        // Relations between the copied tasks come along (A14); those to other tasks stay
        // with the original. A part of an acyclic graph has no circle either.
        const copyOf = new Map(copies.map(({ task, id }) => [task.id, id]));
        const relations = await tx.taskRelation.findMany({
          where: { fromTaskId: { in: [...copyOf.keys()] }, toTaskId: { in: [...copyOf.keys()] } },
          select: { fromTaskId: true, toTaskId: true, type: true },
        });
        await tx.taskRelation.createMany({
          data: relations.map((relation) => ({
            fromTaskId: copyOf.get(relation.fromTaskId) ?? "",
            toTaskId: copyOf.get(relation.toTaskId) ?? "",
            type: relation.type,
            creatorId: userId,
          })),
        });
        // Only people with access to the copy can be responsible there (spec 4.1).
        const allowed = input.people
          ? new Set((await this.peopleWithAccess(copy.id, tx)).map((person) => person.id))
          : new Set<string>();
        await this.copyAutomation(tx, userId, projectId, copy.id, {
          // The column at the same place; none for a column the original does not have.
          column: (id) => columnAt.get(columns.findIndex((column) => column.id === id)),
          person: (id) => allowed.has(id),
        });
        if (input.people) {
          await tx.taskAssignee.createMany({
            data: copies.flatMap(({ task, id }) =>
              task.assignees
                .filter((assignee) => allowed.has(assignee.userId))
                .map((assignee) => ({ taskId: id, userId: assignee.userId })),
            ),
          });
        }
        return { copyId: copy.id, told: added };
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    this.live.projects(await this.live.accessOf(copyId));
    this.live.notifications(told);

    const created = await this.prisma.project.findUniqueOrThrow({
      where: { id: copyId },
      include: forUser(userId),
    });
    return toProjectInfo(created, "OWNER");
  }

  /**
   * Buttons (E4) and rules (E3) of the original for its copy (C5), in their order, through
   * carry.ts: columns by their place, people only those with access to the copy, labels while
   * they are there. A rule keeps its switch but not its last error. The form stays behind.
   */
  private async copyAutomation(
    tx: Prisma.TransactionClient,
    userId: string,
    projectId: string,
    copyId: string,
    carry: Omit<Carry<string>, "label">,
  ): Promise<void> {
    const buttons = await tx.projectButton.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const rules = await tx.projectRule.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const steps = buttons.map((button) => storedSteps(button.steps));
    const actions = rules.map((rule) => storedActions(rule.actions));
    const triggers = rules.map((rule) => storedTrigger(rule.trigger));
    const named = [
      ...[...steps, ...actions]
        .flat()
        .flatMap((action) => ("labelId" in action ? [action.labelId] : [])),
      ...triggers.flatMap((trigger) => (trigger?.kind === "LABEL_ADDED" ? [trigger.labelId] : [])),
    ];
    const labels = new Set(
      (
        await tx.label.findMany({
          where: { id: { in: [...new Set(named)] } },
          select: { id: true },
        })
      ).map((label) => label.id),
    );
    const full: Carry<string> = { ...carry, label: (id) => labels.has(id) };
    const keptButtons = buttons.flatMap((button, index) => {
      const carried = carryActions(steps[index] ?? [], full);
      return carried.length > 0 ? [{ name: button.name, steps: carried }] : [];
    });
    await tx.projectButton.createMany({
      data: keptButtons.map((button, position) => ({
        projectId: copyId,
        name: button.name,
        steps: button.steps,
        position,
      })),
    });
    const keptRules = rules.flatMap((rule, index) => {
      const stored = triggers[index];
      const trigger = stored ? carryTrigger(stored, full) : null;
      const carried = carryActions(actions[index] ?? [], full);
      return trigger && carried.length > 0
        ? [{ name: rule.name, trigger, actions: carried, enabled: rule.enabled }]
        : [];
    });
    if (keptRules.length === 0) return;
    // A rule by time (E6) acts in the copy as the person who made the copy.
    const saver = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, timezone: true },
    });
    const saved = savedNow(saver);
    await tx.projectRule.createMany({
      data: keptRules.map((rule, position) => ({ projectId: copyId, ...rule, position, ...saved })),
    });
  }

  /** Replaces all shares of the project. Only the owner decides who else has access. */
  async setShares(
    userId: string,
    projectId: string,
    shares: SetProjectSharesRequest,
    client: ClientInfo = {},
  ): Promise<ProjectDetails> {
    const { project } = await this.load(userId, projectId, "OWNER");
    notForInbox(project);
    // Last entry wins for duplicates; the owner needs no share.
    const users = new Map(shares.users.map((share) => [share.userId, share.role]));
    users.delete(project.ownerId);
    const teams = new Map(shares.teams.map((share) => [share.teamId, share.role]));

    const [knownUsers, knownTeams] = await Promise.all([
      this.prisma.user.count({ where: { id: { in: [...users.keys()] } } }),
      this.prisma.team.count({ where: { id: { in: [...teams.keys()] } } }),
    ]);
    if (knownUsers !== users.size)
      throw new ApiError(400, "UNKNOWN_USER", "A person does not exist");
    if (knownTeams !== teams.size) throw new ApiError(400, "UNKNOWN_TEAM", "A team does not exist");

    const before = await this.accessIds(projectId);
    const told = await this.prisma.$transaction(async (tx) => {
      await tx.projectMember.deleteMany({ where: { projectId } });
      await tx.projectMember.createMany({
        data: [
          ...[...users].map(([memberId, role]) => ({ projectId, userId: memberId, role })),
          ...[...teams].map(([teamId, role]) => ({ projectId, teamId, role })),
        ],
      });
      // Ids and roles only: who may see the project, never what is in it.
      await recordAudit(tx, {
        kind: "PROJECT_SHARES",
        actorId: userId,
        projectId,
        client,
        details: {
          users: [...users].map(([memberId, role]) => `${memberId}:${role}`),
          teams: [...teams].map(([teamId, role]) => `${teamId}:${role}`),
        },
      });
      // Who got access with this change is told so, also as a member of a team.
      return this.tellAdded(tx, projectId, before, userId);
    });
    this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
    this.live.notifications(told);
    return this.get(userId, projectId);
  }

  /** The owner hands the project to another active user and keeps "Bearbeiten". */
  async transferOwnership(
    userId: string,
    projectId: string,
    newOwnerId: string,
    client: ClientInfo = {},
  ): Promise<ProjectDetails> {
    notForInbox((await this.load(userId, projectId, "OWNER")).project);
    if (newOwnerId !== userId) {
      await this.requireActiveUser(newOwnerId);
      const before = await this.accessIds(projectId);
      const told = await this.prisma.$transaction(async (tx) => {
        await tx.projectMember.deleteMany({
          where: { projectId, userId: { in: [userId, newOwnerId] } },
        });
        await tx.projectMember.create({ data: { projectId, userId, role: "EDIT" } });
        await tx.project.update({ where: { id: projectId }, data: { ownerId: newOwnerId } });
        await recordAudit(tx, {
          kind: "PROJECT_OWNER",
          actorId: userId,
          targetUserId: newOwnerId,
          projectId,
          client,
          details: { from: userId },
        });
        // A new owner who could not see the project before is told that it is theirs now.
        return this.tellAdded(tx, projectId, before, userId);
      });
      this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
      this.live.notifications(told);
    }
    return this.get(userId, projectId);
  }

  /**
   * For admins: projects whose owner is blocked. Admins see name and owner only, never the
   * content, and only for such projects (spec 4.1).
   */
  async listOwnerless(): Promise<OwnerlessProject[]> {
    const projects = await this.prisma.project.findMany({
      // An inbox is personal: it is never handed to somebody else.
      where: { deletedAt: null, kind: { not: "INBOX" }, owner: { disabledAt: { not: null } } },
      select: { id: true, name: true, owner: userSummary },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return projects;
  }

  /**
   * For admins: the only thing an admin may do with someone else's project. Allowed only while
   * the owner's account is blocked; the new owner must be an active user.
   */
  async adminTransferOwnership(
    projectId: string,
    newOwnerId: string,
    adminId: string,
    client: ClientInfo = {},
  ): Promise<OwnerlessProject> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null, kind: { not: "INBOX" } },
      select: { ownerId: true, owner: { select: { disabledAt: true } } },
    });
    if (!project) throw new ApiError(404, "NOT_FOUND", "Project not found");
    if (!project.owner.disabledAt) {
      throw new ApiError(409, "OWNER_ACTIVE", "The owner's account is not blocked");
    }
    await this.requireActiveUser(newOwnerId);
    const before = await this.accessIds(projectId);
    const handedOver = await this.prisma.$transaction(async (tx) => {
      await tx.projectMember.deleteMany({ where: { projectId, userId: newOwnerId } });
      const updated = await tx.project.update({
        where: { id: projectId },
        data: { ownerId: newOwnerId },
        select: { id: true, name: true, owner: userSummary },
      });
      await recordAudit(tx, {
        kind: "PROJECT_OWNER",
        actorId: adminId,
        targetUserId: newOwnerId,
        projectId,
        client,
        details: { from: project.ownerId, byAdmin: true },
      });
      // The new owner is told, unless the project was theirs to see already. The admin who
      // handed it over is not named: admins do not show up in other people's projects. An
      // admin who takes the project themselves is not told about their own doing.
      const told = await this.tellAdded(tx, projectId, before, null, adminId);
      return { updated, told };
    });
    this.live.projects([...before, ...(await this.live.accessOf(projectId))]);
    this.live.notifications(handedOver.told);
    return handedOver.updated;
  }

  private async requireActiveUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { disabledAt: true },
    });
    if (!user || user.disabledAt) {
      throw new ApiError(400, "UNKNOWN_USER", "The new owner must be an active user");
    }
  }
}

/**
 * Whether a project may lie under this parent (C9): not under itself or one of its own, and
 * with everything below it at most PROJECT_LEVELS_MAX levels deep. Projects in the trash
 * count too: they may come back.
 */
async function checkPlace(
  tx: Prisma.TransactionClient,
  projectId: string,
  parentId: string,
): Promise<void> {
  if (parentId === projectId) throw invalidParent("not under itself");
  // The levels from the top down to the parent, the parent included.
  let above = 1;
  let cursor = (
    await tx.project.findUnique({ where: { id: parentId }, select: { parentId: true } })
  )?.parentId;
  while (cursor) {
    if (cursor === projectId) throw outOfTree();
    above += 1;
    if (above >= PROJECT_LEVELS_MAX) throw outOfTree();
    cursor = (await tx.project.findUnique({ where: { id: cursor }, select: { parentId: true } }))
      ?.parentId;
  }
  // The levels of the project and what lies under it.
  let height = 1;
  let level = [projectId];
  for (;;) {
    const below = await tx.project.findMany({
      where: { parentId: { in: level } },
      select: { id: true },
    });
    if (below.length === 0) break;
    height += 1;
    if (above + height > PROJECT_LEVELS_MAX) throw outOfTree();
    level = below.map((project) => project.id);
  }
  if (above + height > PROJECT_LEVELS_MAX) throw outOfTree();
}
