import type { LiveEvent } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { peopleWithAccess } from "../projects/project-access.js";
import { LiveHub } from "./live-hub.js";
import { currentActor, currentTab } from "./live-origin.js";

/**
 * Where a change came from: the tab, and the user who made it. Only that user's own
 * connections get the tab as `origin`, to skip what they did themselves; nobody else learns
 * the tab, nor could use it to hide their changes from it.
 */
interface Origin {
  readonly tab: string | null;
  readonly actor: string | null;
}

const keyOf = (origin: Origin) => `${origin.tab ?? ""}|${origin.actor ?? ""}`;
const here = (): Origin => ({ tab: currentTab(), actor: currentActor() });

/** What waits to go out at the end of this turn of the event loop. */
interface Pending {
  readonly projects: Map<string, { origin: Origin; taskIds: Set<string> | null }>;
  readonly users: Map<
    "projects" | "me" | "notifications",
    Map<string, { origin: Origin; ids: Set<string> }>
  >;
  readonly everybody: Map<"labels" | "customers" | "templates" | "settings", Map<string, Origin>>;
}

const empty = (): Pending => ({ projects: new Map(), users: new Map(), everybody: new Map() });

/**
 * Tells the browsers that something changed (D6). The services call it once their transaction
 * has committed; it never throws and never waits. What is asked for in one turn of the event
 * loop goes out together, after the turn: the same project once, with the tasks of all calls.
 * The receivers of a project are worked out when it goes out, by the rule of project-access.ts:
 * who lost the access meanwhile gets nothing. The tab the request came from goes along as
 * `origin`, to the connections of the user who made the change only.
 */
@Injectable()
export class LiveEventsService {
  private readonly logger = new Logger(LiveEventsService.name);
  private pending = empty();
  private scheduled = false;
  private readonly afterNotes: (() => void)[] = [];

  constructor(
    private readonly hub: LiveHub,
    private readonly prisma: PrismaService,
  ) {}

  /** Something on the board or list of this project changed, perhaps these tasks. */
  project(projectId: string, taskIds?: Iterable<string>): void {
    const origin = here();
    const key = `${projectId}:${keyOf(origin)}`;
    const entry = this.pending.projects.get(key) ?? { origin, taskIds: new Set<string>() };
    if (taskIds === undefined) entry.taskIds = null;
    else if (entry.taskIds) for (const id of taskIds) entry.taskIds.add(id);
    this.pending.projects.set(key, entry);
    this.schedule();
  }

  /** The projects or lists these users see changed: added, gone, renamed, shared, archived. */
  projects(userIds: Iterable<string>): void {
    this.toUsers("projects", userIds);
  }

  /** Something of the user's own changed: "Mein Tag", folders, reminders, profile. */
  me(userId: string): void {
    this.toUsers("me", [userId]);
  }

  /** These users have new notifications, or their state changed. */
  notifications(userIds: Iterable<string>): void {
    this.toUsers("notifications", userIds);
  }

  /**
   * Calls the listener whenever new notifications have committed, once per turn of the event
   * loop: the job that sends e-mails and push messages starts at once, not at the next minute.
   */
  afterNotifications(listener: () => void): void {
    this.afterNotes.push(listener);
  }

  /** The labels changed: everybody sees them. */
  labels(): void {
    this.toEverybody("labels");
  }

  /** The customers changed: everybody sees them. */
  customers(): void {
    this.toEverybody("customers");
  }

  /** A template that is shared with the team changed (E1, E2): everybody sees it. */
  templates(): void {
    this.toEverybody("templates");
  }

  /**
   * Settings of the admins changed (F2, F6). Everybody is told: the address for mails of each
   * person comes from the mailbox; only admins can read the settings themselves.
   */
  settings(): void {
    this.toEverybody("settings");
  }

  /**
   * The ids of the people who have access to a project now, for "before and after". Never
   * throws: it runs after a change has committed, and a failed hint must not turn a saved
   * change into an error. Without an answer nobody is told; the browsers catch up later.
   */
  async accessOf(projectId: string): Promise<string[]> {
    try {
      return (await peopleWithAccess(this.prisma, projectId)).map((person) => person.id);
    } catch (error) {
      this.logger.warn(`Access for a live event not read: ${String(error)}`);
      return [];
    }
  }

  /** Sends what is waiting at once; for tests and the end of a job. */
  async flush(): Promise<void> {
    const { projects, users, everybody } = this.pending;
    this.pending = empty();
    this.scheduled = false;
    // First, before anything waits for the database.
    if (users.has("notifications")) {
      for (const listener of this.afterNotes) {
        try {
          listener();
        } catch (error) {
          this.logger.warn(`A listener for new notifications failed: ${String(error)}`);
        }
      }
    }
    for (const [key, { origin, taskIds }] of await this.alongProjects(projects)) {
      const projectId = key.slice(0, key.indexOf(":"));
      try {
        const people = await this.accessOf(projectId);
        this.sendFrom(people, origin, (tab) => ({
          type: "project",
          projectId,
          ...(taskIds && taskIds.size > 0 ? { taskIds: [...taskIds] } : {}),
          origin: tab,
        }));
      } catch (error) {
        this.logger.warn(`Live event for a project not sent: ${String(error)}`);
      }
    }
    for (const [type, byOrigin] of users) {
      for (const { origin, ids } of byOrigin.values()) {
        this.sendFrom(ids, origin, (tab) => ({ type, origin: tab }));
      }
    }
    for (const [type, origins] of everybody) {
      const ids = this.hub.connections().map(({ owner }) => owner.userId);
      for (const origin of origins.values()) {
        this.sendFrom(ids, origin, (tab) => ({ type, origin: tab }));
      }
    }
  }

  /**
   * A change of tasks concerns every project they stand in (A17): their own and the further
   * ones. The readers of each are told, each about the project they see. Never throws: without
   * an answer only the projects that were named are told.
   */
  private async alongProjects(projects: Pending["projects"]): Promise<Pending["projects"]> {
    const taskIds = new Set<string>();
    for (const entry of projects.values()) for (const id of entry.taskIds ?? []) taskIds.add(id);
    if (taskIds.size === 0) return projects;
    let places: { taskId: string; projectId: string }[];
    try {
      const [placed, tasks] = await Promise.all([
        this.prisma.taskPlacement.findMany({
          where: { taskId: { in: [...taskIds] } },
          select: { taskId: true, projectId: true },
        }),
        this.prisma.task.findMany({
          where: { id: { in: [...taskIds] } },
          select: { id: true, projectId: true },
        }),
      ]);
      places = [
        ...placed,
        ...tasks.map((task) => ({ taskId: task.id, projectId: task.projectId })),
      ];
    } catch (error) {
      this.logger.warn(`Projects of a live event not read: ${String(error)}`);
      return projects;
    }
    const all: Pending["projects"] = new Map(
      [...projects].map(([key, entry]) => [
        key,
        { origin: entry.origin, taskIds: entry.taskIds ? new Set(entry.taskIds) : null },
      ]),
    );
    for (const entry of projects.values()) {
      for (const taskId of entry.taskIds ?? []) {
        for (const place of places.filter((candidate) => candidate.taskId === taskId)) {
          const key = `${place.projectId}:${keyOf(entry.origin)}`;
          const target = all.get(key) ?? { origin: entry.origin, taskIds: new Set<string>() };
          target.taskIds?.add(taskId);
          all.set(key, target);
        }
      }
    }
    return all;
  }

  /** Sends to these users: the tab of the change to its maker only, none to the others. */
  private sendFrom(
    userIds: Iterable<string>,
    origin: Origin,
    event: (tab: string | null) => LiveEvent,
  ): void {
    const ids = [...new Set(userIds)];
    const own = origin.tab !== null ? ids.filter((id) => id === origin.actor) : [];
    const others = ids.filter((id) => !own.includes(id));
    if (own.length > 0) this.hub.send(own, event(origin.tab));
    if (others.length > 0) this.hub.send(others, event(null));
  }

  private toUsers(type: "projects" | "me" | "notifications", userIds: Iterable<string>): void {
    // A tab never shows what it was told about itself; a notification for the very user who
    // caused it (the budget of the AI) has to reach that tab as well: no origin for it.
    const origin: Origin = type === "notifications" ? { tab: null, actor: null } : here();
    const byOrigin =
      this.pending.users.get(type) ?? new Map<string, { origin: Origin; ids: Set<string> }>();
    const entry = byOrigin.get(keyOf(origin)) ?? { origin, ids: new Set<string>() };
    for (const id of userIds) entry.ids.add(id);
    if (entry.ids.size === 0) return;
    byOrigin.set(keyOf(origin), entry);
    this.pending.users.set(type, byOrigin);
    this.schedule();
  }

  private toEverybody(type: "labels" | "customers" | "templates" | "settings"): void {
    const origins = this.pending.everybody.get(type) ?? new Map<string, Origin>();
    const origin = here();
    origins.set(keyOf(origin), origin);
    this.pending.everybody.set(type, origins);
    this.schedule();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      void this.flush();
    });
  }
}
