import {
  type BoardInfo,
  type CreateTaskRequest,
  type CurrentUser,
  dateInZone,
  type MyDayInfo,
  type ProjectInfo,
  type TaskDetails,
  type TaskSummary,
} from "@hakerl/shared";

import { ApiRequestError, type RequestOptions } from "@/api/client";

import { BOARD, overlay, type OverlayContext, TASK, unsentDetails } from "./overlay";
import type { DoneEntry, NewTaskEntry, OfflineStore, OutboxEntry } from "./types";

/** How long an answer is kept on the device. */
export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** With a kept answer at hand, the server gets this long: a weak signal is no signal. */
const PATIENCE_MS = 8000;
/** What can wait in the outbox gets this long. */
const SEND_PATIENCE_MS = 15_000;
/** The outbox is tried again at most this often. */
const FLUSH_PAUSE_MS = 10_000;

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * What is kept: the lists and tasks somebody works with. Never files, the administration, the
 * log, reports, proposals of the AI, foreign calendars or anything about security.
 */
const KEPT = [
  /^\/auth\/me$/,
  /^\/(projects|inbox|folders|favorites|saved-filters|labels|my-day)$/,
  /^\/folders\/place$/,
  /^\/views\/(counts|today|planned|important|assigned|overdue)$/,
  new RegExp(`^/saved-filters/${UUID}/tasks$`),
  new RegExp(`^/projects/${UUID}(/(board|people|fields))?$`),
  new RegExp(`^/tasks/${UUID}(/(comments|relations|reminders))?$`),
];
export const isKept = (path: string) => KEPT.some((pattern) => pattern.test(path));

type Run = <T>(path: string, options: RequestOptions) => Promise<T>;

export interface OfflineSnapshot {
  /** The server cannot be reached. */
  readonly offline: boolean;
  /** What waits to be sent, oldest first, with what the server refused. */
  readonly entries: readonly OutboxEntry[];
  /** The outbox is on its way. */
  readonly sending: boolean;
}

/** No answer from Hakerl: no network, or only the web server in front of it answered. */
export function isUnreachable(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    (error.code === "NETWORK" ||
      (error.code === "UNKNOWN" && [502, 503, 504].includes(error.status)))
  );
}

const onlyOnline = () => new ApiRequestError(0, "OFFLINE", "This needs a connection");

interface LayerOptions {
  readonly store: OfflineStore;
  /** Sends a request to the server, without this layer. */
  readonly request: Run;
  /** Whose data this device keeps. */
  readonly userId: string;
  /** The server answers again and the outbox is through: everything shown is asked anew. */
  readonly onBack?: () => void;
  /** Somebody else is signed in, or nobody: this layer is over. */
  readonly onEnded?: () => void;
  /** Other tabs changed the outbox, or have to know that this one did. */
  readonly channel?: Pick<BroadcastChannel, "postMessage"> & {
    onmessage: ((event: MessageEvent) => void) | null;
  };
  /** Runs `work` in one tab at a time. */
  readonly alone?: (work: () => Promise<void>) => Promise<void>;
}

/**
 * Working without a connection (H2, spec 4.27). It stands between the app and the
 * server and is only there while the user has switched it on for this device. Answers to what
 * is in KEPT are kept; without a connection the kept answer is given instead. Two changes work
 * without a connection: a new task and the tick of a task. They wait in the outbox and are
 * sent in their order once the server answers. Everything else says that it needs one.
 */
export class OfflineLayer {
  private readonly listeners = new Set<() => void>();
  /** When the answer shown for an address came from the server. */
  private readonly stamps = new Map<string, number>();
  /** Tasks sent in the meantime: the id they had here, and the one of the server. */
  private readonly sent = new Map<string, string>();
  /** Tasks put together from a list: their description and checklist are not known. */
  private readonly partial = new WeakSet<object>();
  private user: CurrentUser | null = null;
  private snapshot: OfflineSnapshot = { offline: false, entries: [], sending: false };
  private flushing: Promise<void> | null = null;
  private lastContact = 0;
  private lastFlush = 0;
  private over = false;
  readonly ready: Promise<void>;

  private readonly options: LayerOptions;

  constructor(options: LayerOptions) {
    this.options = options;
    this.ready = this.start().catch(() => {
      // Blocked storage: the app works like without this layer.
    });
    if (options.channel) {
      options.channel.onmessage = () => {
        void this.reload();
      };
    }
  }

  get userId(): string {
    return this.options.userId;
  }

  getSnapshot = (): OfflineSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** When the server last answered for this address, or, for one never kept, at all. */
  stampOf(path: string): number | null {
    return this.stamps.get(path) ?? (this.lastContact || null);
  }

  /** When this address was last kept, or null. */
  stampOfKept(path: string): number | null {
    return this.stamps.get(path) ?? null;
  }

  isPartial(task: object): boolean {
    return this.partial.has(task);
  }

  /** A request of the app. */
  async call<T>(path: string, options: RequestOptions, run: Run): Promise<T> {
    if (this.over) return run<T>(path, options);
    await this.ready;
    const now = this.renamed(path);
    const method = options.method ?? "GET";
    return method === "GET"
      ? this.read<T>(now, options, run)
      : (this.write(now, options, run) as Promise<T>);
  }

  /** Asks whether the server is there again; then the outbox goes out. */
  async probe(): Promise<void> {
    if (this.over) return;
    try {
      await this.call("/auth/me", {}, this.options.request);
    } catch {
      // Still away.
    }
  }

  /** The browser says that the network is gone. */
  lost(): void {
    this.update({ offline: true });
  }

  /** Sends what waits, one after the other. Safe to call at any time. */
  flush(): Promise<void> {
    if (this.over) return Promise.resolve();
    this.lastFlush = Date.now();
    this.flushing ??= (async () => {
      const alone = this.options.alone ?? ((work: () => Promise<void>) => work());
      try {
        await alone(() => this.sendAll());
      } finally {
        this.flushing = null;
        this.update({ sending: false });
      }
    })();
    return this.flushing;
  }

  /** One more try for an entry that was refused. */
  async again(id: string): Promise<void> {
    const entry = this.snapshot.entries.find((one) => one.id === id);
    if (!entry) return;
    const { problem: _, ...rest } = entry;
    await this.keep(rest);
    await this.probe();
    await this.flush();
    this.options.onBack?.();
  }

  /** A new task that was refused goes to the own inbox instead, without column and people. */
  async toInbox(id: string): Promise<void> {
    const entry = this.snapshot.entries.find((one) => one.id === id);
    if (entry?.kind !== "create") return;
    const inbox = await this.call<ProjectInfo>("/inbox", {}, this.options.request);
    const { columnId: _, assigneeIds: __, ...body } = entry.body;
    await this.keep({ ...entry, projectId: inbox.id, body });
    await this.again(id);
  }

  async discard(id: string): Promise<void> {
    await this.options.store.dropEntry(id);
    await this.changed();
    this.options.onBack?.();
  }

  /** Forgets everything of this user; the outbox only when asked to. */
  async forget({ outbox }: { outbox: boolean }): Promise<void> {
    this.over = true;
    const { store, userId } = this.options;
    await store.clearAnswers();
    if (outbox) {
      for (const entry of await store.entries()) {
        if (entry.userId === userId) await store.dropEntry(entry.id);
      }
    }
    this.update({ entries: [], offline: false });
    this.options.channel?.postMessage("changed");
  }

  // ---------------------------------------------------------------------------------------------

  private async start(): Promise<void> {
    const { store, userId } = this.options;
    const now = Date.now();
    for (const answer of await store.answers()) {
      if (answer.userId !== userId || now - answer.at > KEEP_MS)
        await store.dropAnswer(answer.path);
      else {
        this.stamps.set(answer.path, answer.at);
        this.lastContact = Math.max(this.lastContact, answer.at);
      }
    }
    const me = await store.answer("/auth/me");
    if (me) this.user = me.data as CurrentUser;
    await this.reload();
  }

  private async reload(): Promise<void> {
    if (this.over) return;
    const all = await this.options.store.entries();
    this.update({ entries: all.filter((entry) => entry.userId === this.options.userId) });
  }

  /** The outbox was changed here: this tab and the others read it again. */
  private async changed(): Promise<void> {
    await this.reload();
    this.options.channel?.postMessage("changed");
  }

  private async keep(entry: OutboxEntry): Promise<void> {
    await this.options.store.putEntry(entry);
    await this.changed();
  }

  private update(part: Partial<OfflineSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...part };
    for (const listener of this.listeners) listener();
  }

  /** The address with the id of the server, where a task had one of this device before. */
  private renamed(path: string): string {
    for (const [here, there] of this.sent) {
      if (path.includes(here)) return path.replace(here, there);
    }
    return path;
  }

  private ticked(taskId: string): DoneEntry | undefined {
    return this.snapshot.entries.find(
      (entry): entry is DoneEntry => entry.kind === "done" && entry.taskId === taskId,
    );
  }

  private unsentIn(path: string): NewTaskEntry | undefined {
    return this.snapshot.entries.find(
      (entry): entry is NewTaskEntry => entry.kind === "create" && path.includes(entry.id),
    );
  }

  // The caller knows what lies under an address, like at `api`.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  private async kept<T>(path: string): Promise<{ at: number; data: T } | null> {
    try {
      const answer = await this.options.store.answer(path);
      if (answer?.userId !== this.options.userId) return null;
      return Date.now() - answer.at > KEEP_MS ? null : { at: answer.at, data: answer.data as T };
    } catch {
      return null;
    }
  }

  private async context(): Promise<OverlayContext | null> {
    if (!this.user) return null;
    const [projects, inbox] = await Promise.all([
      this.kept<ProjectInfo[]>("/projects"),
      this.kept<ProjectInfo>("/inbox"),
    ]);
    const names = new Map(projects?.data.map((project) => [project.id, project.name]));
    if (inbox) names.set(inbox.data.id, inbox.data.name);
    return { user: this.user, projectName: (id) => names.get(id) ?? "" };
  }

  private async overlaid<T>(path: string, data: unknown): Promise<T> {
    if (this.snapshot.entries.length === 0) return data as T;
    const context = await this.context();
    return (context ? overlay(path, data, this.snapshot.entries, context) : data) as T;
  }

  private async read<T>(path: string, options: RequestOptions, run: Run): Promise<T> {
    const unsent = this.unsentIn(path);
    if (unsent) {
      const context = await this.context();
      if (context && TASK.test(path)) return unsentDetails(unsent, context) as T;
      // Nothing can hang on a task the server does not know yet.
      if (/\/(comments|relations|reminders|notes)$/.test(path)) return [] as T;
      throw onlyOnline();
    }
    const keep = isKept(path);
    const kept = keep ? await this.kept<T>(path) : null;
    let data: T;
    try {
      data = await (kept
        ? this.impatient((signal) => run<T>(path, { ...options, signal }), options.signal)
        : run<T>(path, options));
    } catch (error) {
      if (isUnreachable(error)) {
        this.lost();
        if (!kept) throw path === "/auth/me" ? error : onlyOnline();
        this.stamps.set(path, kept.at);
        return this.overlaid<T>(path, kept.data);
      }
      if (error instanceof ApiRequestError) {
        this.reached();
        if (error.status === 401) await this.end();
        // Taken away or deleted: nothing of it stays here either.
        else if (keep && [403, 404].includes(error.status)) await this.dropBelow(path);
      }
      throw error;
    }
    if (path === "/auth/me") {
      const me = data as CurrentUser | null;
      if (me?.id !== this.options.userId) {
        await this.end();
        return data;
      }
      this.user = me;
    }
    this.reached();
    if (keep) await this.store(path, data);
    return this.overlaid<T>(path, data);
  }

  /** Runs a request that is given up after a while; giving up reads like no connection. */
  private async impatient<T>(
    work: (signal: AbortSignal) => Promise<T>,
    outer?: AbortSignal,
    ms = PATIENCE_MS,
  ): Promise<T> {
    const patience = new AbortController();
    const timer = setTimeout(() => {
      patience.abort();
    }, ms);
    try {
      return await work(outer ? AbortSignal.any([outer, patience.signal]) : patience.signal);
    } catch (error) {
      if (patience.signal.aborted && !outer?.aborted) {
        throw new ApiRequestError(0, "NETWORK", "The server did not answer in time");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async store(path: string, data: unknown): Promise<void> {
    const at = Date.now();
    this.stamps.set(path, at);
    if (this.over) return;
    try {
      await this.options.store.putAnswer({ path, userId: this.options.userId, at, data });
      if (path === "/projects") await this.dropForeign(data as ProjectInfo[]);
    } catch {
      // No room on the device: the app itself does not depend on it.
    }
  }

  /** What lies in projects the user does not see any more goes with them. */
  private async dropForeign(projects: readonly ProjectInfo[]): Promise<void> {
    const inbox = await this.kept<ProjectInfo>("/inbox");
    if (!inbox) return;
    const seen = new Set([inbox.data.id, ...projects.map((project) => project.id)]);
    for (const answer of await this.options.store.answers()) {
      const board = /^\/projects\/([0-9a-f-]{36})/.exec(answer.path)?.[1];
      const task = TASK.test(answer.path) ? (answer.data as TaskDetails) : null;
      if (
        (board && !seen.has(board)) ||
        (task &&
          ![task.projectId, ...(task.alsoIn ?? []).map(({ id }) => id)].some((id) => seen.has(id)))
      ) {
        await this.dropBelow(answer.path);
      }
    }
  }

  private async dropBelow(path: string): Promise<void> {
    const { store } = this.options;
    for (const answer of await store.answers()) {
      if (answer.path === path || answer.path.startsWith(`${path}/`)) {
        this.stamps.delete(answer.path);
        await store.dropAnswer(answer.path);
      }
    }
  }

  /** The session is over, or somebody else is signed in. What was not sent yet stays. */
  private async end(): Promise<void> {
    if (this.over) return;
    await this.forget({ outbox: false });
    this.options.onEnded?.();
  }

  private reached(): void {
    this.lastContact = Date.now();
    const waits = this.snapshot.entries.some((entry) => !entry.problem);
    if (!this.snapshot.offline) {
      if (!waits || this.flushing || Date.now() - this.lastFlush < FLUSH_PAUSE_MS) return;
    }
    this.update({ offline: false });
    void this.flush().then(() => {
      this.options.onBack?.();
    });
  }

  private async write(path: string, options: RequestOptions, run: Run): Promise<unknown> {
    const unsent = this.unsentIn(`${path} ${JSON.stringify(options.body ?? null)}`);
    if (unsent) return this.change(unsent, path, options);

    const project = new RegExp(`^/projects/(${UUID})/tasks$`).exec(path)?.[1];
    if (project && options.method === "POST") {
      const body = {
        ...(options.body as CreateTaskRequest),
        clientKey: crypto.randomUUID(),
      };
      return this.orQueue(
        (signal) => run<TaskDetails>(path, { ...options, body, signal }),
        async () => {
          const { clientKey, ...rest } = body;
          const entry: NewTaskEntry = {
            kind: "create",
            id: clientKey,
            userId: this.options.userId,
            at: Date.now(),
            projectId: project,
            body: rest,
          };
          const context = await this.context();
          if (!context) throw onlyOnline();
          await this.keep(entry);
          return unsentDetails(entry, context);
        },
      );
    }

    const task = TASK.exec(path)?.[1];
    const changes = options.body as Record<string, unknown> | undefined;
    const done = changes?.["done"];
    if (
      task &&
      options.method === "PATCH" &&
      typeof done === "boolean" &&
      Object.keys(changes ?? {}).length === 1
    ) {
      return this.orQueue(
        async (signal) => {
          const answer = await run<TaskDetails>(path, { ...options, signal });
          const standing = this.ticked(task);
          if (standing) await this.discardQuietly(standing.id);
          return answer;
        },
        () => this.tick(task, done),
      );
    }

    const taken = new RegExp(`^/tasks/(${UUID})/undo-done$`).exec(path)?.[1];
    if (taken) {
      const standing = this.ticked(taken);
      if (standing) return this.tick(taken, false);
    }

    try {
      const answer = await run<unknown>(path, options);
      this.reached();
      return answer;
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      this.lost();
      throw path.startsWith("/auth/") ? error : onlyOnline();
    }
  }

  private async orQueue(
    send: (signal: AbortSignal) => Promise<unknown>,
    queue: () => Promise<unknown>,
  ): Promise<unknown> {
    try {
      // Given up here, it may still have arrived: the key keeps it from being made twice, and
      // a tick is the same the second time.
      const answer = await this.impatient(send, undefined, SEND_PATIENCE_MS);
      this.reached();
      return answer;
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      this.lost();
      return queue();
    }
  }

  /** Ticks a task off or opens it again, to be sent later. */
  private async tick(taskId: string, done: boolean): Promise<TaskDetails> {
    const before = await this.known(taskId);
    if (!before) throw onlyOnline();
    const standing = this.ticked(taskId);
    if (before.done === done) {
      // As the server has it: nothing to send any more.
      if (standing) await this.discardQuietly(standing.id);
    } else {
      await this.keep({
        kind: "done",
        id: `done:${taskId}`,
        userId: this.options.userId,
        at: standing?.at ?? Date.now(),
        taskId,
        title: before.title,
        done,
      });
    }
    const after = { ...before, done, doneAt: done ? new Date().toISOString() : null };
    if (this.partial.has(before)) this.partial.add(after);
    return after;
  }

  private async discardQuietly(id: string): Promise<void> {
    await this.options.store.dropEntry(id);
    await this.changed();
  }

  /** A task as the server had it last: opened before, or at least seen in a list. */
  private async known(taskId: string): Promise<TaskDetails | null> {
    const opened = await this.kept<TaskDetails>(`/tasks/${taskId}`);
    if (opened) return opened.data;
    const context = await this.context();
    for (const answer of await this.options.store.answers()) {
      const tasks: readonly TaskSummary[] = BOARD.test(answer.path)
        ? (answer.data as BoardInfo).tasks
        : answer.path === "/my-day"
          ? (answer.data as MyDayInfo).tasks
          : Array.isArray(answer.data) && /^\/(views|saved-filters)\//.test(answer.path)
            ? (answer.data as TaskSummary[])
            : [];
      const task = tasks.find((one) => one.id === taskId);
      if (!task) continue;
      const at = new Date(answer.at).toISOString();
      const details: TaskDetails = {
        description: "",
        doneAt: null,
        creator: null,
        createdAt: at,
        updatedAt: at,
        subtasks: [],
        attachments: [],
        recurrence: null,
        nextTask: null,
        customerInherited: false,
        projectArchived: false,
        projectName: context?.projectName(task.projectId) ?? "",
        role: "EDIT",
        ...task,
      };
      this.partial.add(details);
      return details;
    }
    return null;
  }

  /** What can be done with a task that is not sent yet: tick, "Mein Tag", take back. */
  private async change(
    entry: NewTaskEntry,
    path: string,
    options: RequestOptions,
  ): Promise<unknown> {
    const context = await this.context();
    const body = options.body as Record<string, unknown> | undefined;
    if (context && TASK.test(path)) {
      if (options.method === "DELETE") {
        await this.discardQuietly(entry.id);
        return undefined;
      }
      const done = body?.["done"];
      if (typeof done === "boolean" && Object.keys(body ?? {}).length === 1) {
        const next = { ...entry, done };
        await this.keep(next);
        return unsentDetails(next, context);
      }
    }
    if (context && path === `/tasks/${entry.id}/undo-done`) {
      const next = { ...entry, done: false };
      await this.keep(next);
      return unsentDetails(next, context);
    }
    if (context && path === "/my-day" && options.method === "POST") {
      const day = dateInZone(new Date(), context.user.timezone);
      await this.keep({ ...entry, myDay: day });
      const kept = await this.kept<MyDayInfo>("/my-day");
      return this.overlaid(
        "/my-day",
        kept?.data ?? { day, tasks: [], suggestions: [], schedule: [] },
      );
    }
    throw onlyOnline();
  }

  private async sendAll(): Promise<void> {
    // Another tab may have sent some of it while this one waited for its turn.
    await this.reload();
    for (const { id } of this.snapshot.entries) {
      const entry = this.snapshot.entries.find((one) => one.id === id);
      if (!entry || entry.problem) continue;
      this.update({ sending: true });
      try {
        await this.send(entry);
        await this.discardQuietly(entry.id);
      } catch (error) {
        const refused =
          error instanceof ApiRequestError &&
          !isUnreachable(error) &&
          ![401, 429].includes(error.status);
        if (!refused) {
          // No connection again, the session is over, or too fast: everything stays as it is.
          if (isUnreachable(error)) this.lost();
          return;
        }
        await this.keep({ ...entry, problem: { status: error.status, code: error.code } });
      }
    }
  }

  private async send(entry: OutboxEntry): Promise<void> {
    const { request } = this.options;
    if (entry.kind === "done") {
      await request(`/tasks/${entry.taskId}`, { method: "PATCH", body: { done: entry.done } });
      return;
    }
    let task: TaskDetails;
    try {
      task = await request<TaskDetails>(`/projects/${entry.projectId}/tasks`, {
        method: "POST",
        body: { ...entry.body, clientKey: entry.id },
      });
    } catch (error) {
      // It arrived the first time, and somebody has moved it out of sight since.
      if (error instanceof ApiRequestError && error.code === "ALREADY_CREATED") return;
      throw error;
    }
    this.sent.set(entry.id, task.id);
    // While it was on its way, it may have been ticked, planned or taken back here.
    const latest = this.snapshot.entries.find((one) => one.id === entry.id);
    if (latest?.kind !== "create") {
      await request(`/tasks/${task.id}`, { method: "DELETE" });
      return;
    }
    // "Mein Tag" is empty again every morning: yesterday's plan is not carried on.
    const today = dateInZone(new Date(), this.user?.timezone ?? "UTC");
    if (latest.myDay === today) {
      await request("/my-day", { method: "POST", body: { taskId: task.id } });
    }
    if (latest.done) await request(`/tasks/${task.id}`, { method: "PATCH", body: { done: true } });
  }
}
