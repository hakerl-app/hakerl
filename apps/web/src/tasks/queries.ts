import type {
  ApplyElaborationRequest,
  ApplyMergeRequest,
  ApplyShredRequest,
  ArchiveDoneResult,
  AttachmentLimits,
  BoardInfo,
  CommentInfo,
  CommentRequest,
  CreateLabelRequest,
  CreateLinkRequest,
  CreateRelationRequest,
  CreateReminderRequest,
  CreateSubtaskRequest,
  CreateTaskRequest,
  LabelInfo,
  MergeResult,
  MergeUndo,
  ReminderInfo,
  TaskDetails,
  TaskRelationInfo,
  TaskSummary,
  TrashedTask,
  UndoDoneRequest,
  UpdateSubtaskRequest,
  UpdateTaskRequest,
} from "@hakerl/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { api, uploadFile } from "@/api/client";
import { offlineState } from "@/offline/offline";
import { fetchInbox, INBOX_KEY } from "@/projects/queries";

import { CoverError, makeCover } from "./cover-image";

const boardKey = (projectId: string) => ["board", projectId] as const;
/** The fixed views across projects (B2); a change to any task can change any of them. */
export const VIEWS_KEY = ["views"] as const;

const taskKey = (taskId: string) => ["task", taskId] as const;
const archiveKey = (projectId: string) => ["archive", projectId] as const;
const remindersKey = (taskId: string) => ["task", taskId, "reminders"] as const;
const trashKey = (projectId: string) => ["trash", projectId] as const;

/** Refreshes what lists tasks: the board of the project and the views across projects. */
export function refreshLists(queryClient: QueryClient, projectId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: boardKey(projectId) }),
    queryClient.invalidateQueries({ queryKey: VIEWS_KEY }),
  ]);
}

/** Columns and tasks of a project. */
export function useBoard(projectId: string, enabled = true) {
  return useQuery({
    queryKey: boardKey(projectId),
    queryFn: () => api<BoardInfo>(`/projects/${projectId}/board`),
    enabled,
  });
}

/**
 * A new task at the end of a list. Tasks entered quickly one after the other are sent in that
 * order (scope); the lists catch up in the background, so the next entry does not wait.
 */
export function useCreateTask(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: `board-add:${projectId}` },
    mutationFn: (
      body: Pick<CreateTaskRequest, "title" | "due" | "priority" | "assigneeIds"> & {
        /** The whole pasted line, where its title had to be cut (B8). */
        description?: string;
      },
    ) => api<TaskDetails>(`/projects/${projectId}/tasks`, { method: "POST", body }),
    onSettled: () => {
      void refreshLists(queryClient, projectId);
    },
  });
}

/**
 * Adds a task from anywhere in the app (B3, U3): to a project or list, or without one to the
 * user's inbox. In a project with several columns the task goes to the end of the first one.
 */
export function useQuickAdd() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      title,
      projectId,
      due = null,
      priority,
      assigneeIds,
      templateId,
      description,
    }: {
      title: string;
      projectId: string | null;
      /** The whole pasted line, where its title had to be cut (B8). */
      description?: string;
      /** Day and time from the line (B4), or the day of the after-hours hint (B13). */
      due?: { date: string; time: string | null } | null;
      priority?: CreateTaskRequest["priority"];
      assigneeIds?: string[];
      /** A task template (E1): it brings everything; a title of its own wins over its title. */
      templateId?: string | undefined;
    }) => {
      // The inbox is the same for the whole session: ask once, then use what is known.
      const target =
        projectId ??
        (
          await queryClient.query({
            queryKey: INBOX_KEY,
            queryFn: fetchInbox,
            staleTime: "static",
          })
        ).id;
      if (templateId) {
        return api<TaskDetails>(`/task-templates/${templateId}/apply`, {
          method: "POST",
          body: { projectId: target, ...(title.trim() ? { title: title.trim() } : {}) },
        });
      }
      const body = {
        title,
        ...(due ? { due } : {}),
        ...(priority ? { priority } : {}),
        ...(assigneeIds && assigneeIds.length > 0 ? { assigneeIds } : {}),
        ...(description ? { description } : {}),
      };
      return api<TaskDetails>(`/projects/${target}/tasks`, { method: "POST", body });
    },
    // The note is saved; the lists catch up in the background, the next note can follow.
    onSuccess: (task) => {
      void refreshLists(queryClient, task.projectId);
    },
  });
}

export function useTask(taskId: string) {
  return useQuery({
    queryKey: taskKey(taskId),
    queryFn: () => api<TaskDetails>(`/tasks/${taskId}`),
    retry: false,
  });
}

/** What a changed task means for the screen: the task itself and the lists that show it. */
export function afterTaskUpdate(
  queryClient: QueryClient,
  task: TaskDetails,
  changes: UpdateTaskRequest,
) {
  // Put together from a list without a connection (H2), it lacks what the lists do not say.
  if (!offlineState.layer()?.isPartial(task)) queryClient.setQueryData(taskKey(task.id), task);
  return Promise.all([
    refreshLists(queryClient, task.projectId),
    queryClient.invalidateQueries({ queryKey: archiveKey(task.projectId) }),
    // Reminders "before the due date" move with the due date.
    queryClient.invalidateQueries({ queryKey: remindersKey(task.id) }),
    // A task that moved to another project (B3) left a board or an archive behind.
    ...(changes.projectId === undefined
      ? []
      : [["board"], ["archive"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  ]);
}

/**
 * Takes a check-off of a moment ago back (V52): the task is open again at the place it had
 * before, and a repeating task takes the next one of its series back. Everything that shows
 * tasks is asked anew.
 */
export async function undoDone(
  queryClient: QueryClient,
  taskId: string,
  before: UndoDoneRequest,
): Promise<TaskDetails> {
  const task = await api<TaskDetails>(`/tasks/${taskId}/undo-done`, {
    method: "POST",
    body: before,
  });
  await afterTaskUpdate(queryClient, task, { done: false });
  return task;
}

/** Where a task stood before it was moved (V52). */
export interface PlaceBefore {
  projectId: string;
  columnId: string;
  /** Its place among the cards the board showed in that column, 0 at the top. */
  index: number;
  /** Its stored position there, as the board gave it. */
  position: number;
  done: boolean;
  /** Who was responsible: a move to another project takes away who has no access there. */
  assigneeIds: string[];
}

/** The place of a task on the board of its project, right before it is moved (V52). */
export function placeBefore(task: TaskSummary, board: BoardInfo | undefined): PlaceBefore {
  const ahead = (board?.tasks ?? []).filter(
    (entry) =>
      entry.columnId === task.columnId && entry.id !== task.id && entry.position < task.position,
  );
  return {
    projectId: task.projectId,
    columnId: task.columnId,
    index: ahead.length,
    position: task.position,
    done: task.done,
    assigneeIds: task.assignees.map((person) => person.id),
  };
}

/**
 * Puts a task back where it stood before a move (V52): into its project, its column and its
 * place there, with the people who were responsible.
 */
export async function moveBack(
  queryClient: QueryClient,
  moved: TaskDetails,
  before: PlaceBefore,
): Promise<TaskDetails> {
  const otherProject = moved.projectId !== before.projectId;
  // Into the done column a move checked the task off (C11): it is taken back like a tick,
  // with the next task of its series.
  if (!otherProject && !before.done && moved.done) {
    return undoDone(queryClient, moved.id, {
      columnId: before.columnId,
      position: before.position,
    });
  }
  if (otherProject) {
    await api<TaskDetails>(`/tasks/${moved.id}`, {
      method: "PATCH",
      body: { projectId: before.projectId },
    });
  }
  const changes: UpdateTaskRequest = {
    columnId: before.columnId,
    position: before.index,
    ...(otherProject ? { assigneeIds: before.assigneeIds } : {}),
  };
  let task: TaskDetails;
  try {
    task = await api<TaskDetails>(`/tasks/${moved.id}`, { method: "PATCH", body: changes });
  } catch (error) {
    // Back in its project, but not at its place (the column went, a person lost access):
    // what shows tasks is asked anew, so nothing shows it where it no longer is.
    if (otherProject) {
      await Promise.all(
        [["board"], ["archive"], VIEWS_KEY, taskKey(moved.id)].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    }
    throw error;
  }
  await afterTaskUpdate(
    queryClient,
    task,
    otherProject ? { ...changes, projectId: before.projectId } : changes,
  );
  return task;
}

/** The changes of one task are sent one after the other, in the order they were made. */
const taskScope = (taskId: string) => ({ id: `task:${taskId}` });

/**
 * Changes a task and refreshes the task view and the board of its project.
 *
 * @param taskId for the fields of one task: its changes are then sent one after the other,
 *   in the order they were made, so a quick second choice is never overtaken by the first
 */
export function useUpdateTask(taskId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    ...(taskId ? { scope: taskScope(taskId) } : {}),
    mutationFn: ({ id, changes }: { id: string; changes: UpdateTaskRequest }) =>
      api<TaskDetails>(`/tasks/${id}`, { method: "PATCH", body: changes }),
    onSuccess: (task, { changes }) => afterTaskUpdate(queryClient, task, changes),
  });
}

/**
 * What a task shows for one of its values while a change of it is on its way (V50): the
 * screen answers at once with the chosen value, the server follows. Once the answer is in, the
 * stored value is shown again: the chosen one, or after a refusal the old one (the failure is
 * said where the mutation's error is shown).
 */
export function shownValue<K extends "done" | "starred">(
  update: { isPending: boolean; variables: { id: string; changes: UpdateTaskRequest } | undefined },
  task: { id: string } & Record<K, boolean>,
  key: K,
): boolean {
  const asked =
    update.isPending && update.variables?.id === task.id ? update.variables.changes : null;
  const value = asked?.[key];
  return typeof value === "boolean" ? value : task[key];
}

/**
 * Saves a change of a task for a field that may be gone when the answer comes: the view is
 * closed while the field is still in use (U1), or right after a choice was made. The field
 * cannot say any more that saving failed, so the failure is handed to `onError`, which has to
 * reach a place that is still there.
 */
export function useSaveTaskOnClose(): (
  taskId: string,
  changes: UpdateTaskRequest,
  onError: (error: unknown) => void,
  onSuccess?: () => void,
) => void {
  const queryClient = useQueryClient();
  return useCallback(
    (taskId, changes, onError, onSuccess) => {
      // Run through the cache of mutations, in the line of this task: it does not depend on
      // a component that is mounted.
      queryClient
        .getMutationCache()
        .build(queryClient, {
          scope: taskScope(taskId),
          mutationFn: (body: UpdateTaskRequest) =>
            api<TaskDetails>(`/tasks/${taskId}`, { method: "PATCH", body }),
          onSuccess: (task: TaskDetails) => afterTaskUpdate(queryClient, task, changes),
        })
        .execute(changes)
        .then(onSuccess, onError);
    },
    [queryClient],
  );
}

/** Moves a task to the trash. */
export function useTrashTask(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => api<undefined>(`/tasks/${taskId}`, { method: "DELETE" }),
    onSuccess: (_result, taskId) => {
      queryClient.removeQueries({ queryKey: taskKey(taskId) });
      return Promise.all(
        [boardKey(projectId), archiveKey(projectId), trashKey(projectId), VIEWS_KEY].map(
          (queryKey) => queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
}

/**
 * Takes over what the user kept of an AI suggestion for the task (K5): steps as checklist
 * items and text for the end of the description, both together or neither.
 */
export function useApplySuggestion(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: taskScope(taskId),
    mutationFn: (parts: ApplyElaborationRequest) =>
      api<TaskDetails>(`/ai/tasks/${taskId}/elaborate/apply`, { method: "POST", body: parts }),
    onSuccess: (task) => afterTaskUpdate(queryClient, task, {}),
  });
}

/** Takes over the chosen steps of "Schreddern" as checklist items with minutes (K11). */
export function useApplyShred(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: taskScope(taskId),
    mutationFn: (request: ApplyShredRequest) =>
      api<TaskDetails>(`/ai/tasks/${taskId}/shred/apply`, { method: "POST", body: request }),
    onSuccess: (task) => afterTaskUpdate(queryClient, task, {}),
  });
}

/**
 * Checklist changes (A8). Every call answers with the whole task, which replaces the cached one.
 */
/** Puts a checklist item that was just removed back, at its place and with its tick (V52). */
export async function restoreSubtask(
  queryClient: QueryClient,
  taskId: string,
  item: CreateSubtaskRequest,
): Promise<TaskDetails> {
  const task = await api<TaskDetails>(`/tasks/${taskId}/subtasks`, { method: "POST", body: item });
  queryClient.setQueryData(taskKey(task.id), task);
  await refreshLists(queryClient, task.projectId);
  return task;
}

export function useSubtaskMutations(taskId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (task: TaskDetails) => {
    queryClient.setQueryData(taskKey(task.id), task);
    // The task itself is up to date now. The lists catch up in the background: the checklist
    // must not stay locked while they load, or a quickly typed next item would be lost.
    void refreshLists(queryClient, task.projectId);
  };
  return {
    add: useMutation({
      // In the line of this task: items typed one right after the other arrive in their order.
      scope: taskScope(taskId),
      mutationFn: (title: string) =>
        api<TaskDetails>(`/tasks/${taskId}/subtasks`, { method: "POST", body: { title } }),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, changes }: { id: string; changes: UpdateSubtaskRequest }) =>
        api<TaskDetails>(`/subtasks/${id}`, { method: "PATCH", body: changes }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<TaskDetails>(`/subtasks/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export const LABELS_KEY = ["labels"] as const;

/** All labels; the list is the same for every project (A9). */
export function useLabels() {
  return useQuery({ queryKey: LABELS_KEY, queryFn: () => api<LabelInfo[]>("/labels") });
}

export function useCreateLabel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateLabelRequest) => api<LabelInfo>("/labels", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LABELS_KEY }),
  });
}

/** Size and type limits of uploads; they only change when the server is reconfigured. */
export function useAttachmentLimits() {
  return useQuery({
    queryKey: ["attachments", "limits"],
    queryFn: () => api<AttachmentLimits>("/attachments/limits"),
    staleTime: Infinity,
  });
}

/** Files and links of a task (A10). Every call answers with the whole task. */
export function useAttachmentMutations(taskId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (task: TaskDetails) => {
    queryClient.setQueryData(taskKey(task.id), task);
    return refreshLists(queryClient, task.projectId);
  };
  return {
    upload: useMutation({
      mutationFn: (file: File) =>
        uploadFile<TaskDetails>(
          `/tasks/${taskId}/attachments?name=${encodeURIComponent(file.name)}`,
          file,
        ),
      onSuccess,
    }),
    addLink: useMutation({
      mutationFn: (link: CreateLinkRequest) =>
        api<TaskDetails>(`/tasks/${taskId}/links`, { method: "POST", body: link }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<TaskDetails>(`/attachments/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
    /**
     * The cover of the card (C15): the browser loads the picture, makes the small copy and
     * sends it; taking it off sends nothing but the request.
     */
    cover: useMutation({
      mutationFn: async ({ id, on }: { id: string; on: boolean }) => {
        if (!on) return api<TaskDetails>(`/attachments/${id}/cover`, { method: "DELETE" });
        const original = await fetch(`/api/attachments/${id}/file`, { credentials: "same-origin" });
        if (!original.ok) throw new CoverError("The picture cannot be loaded");
        const small = await makeCover(await original.blob());
        return uploadFile<TaskDetails>(`/attachments/${id}/cover`, small, "PUT");
      },
      onSuccess,
    }),
  };
}

const commentsKey = (taskId: string) => ["task", taskId, "comments"] as const;

/** The comments of a task, oldest first (A11). */
export function useComments(taskId: string) {
  return useQuery({
    queryKey: commentsKey(taskId),
    queryFn: () => api<CommentInfo[]>(`/tasks/${taskId}/comments`),
  });
}

/** Writing, changing and removing comments; the board shows their number. */
export function useCommentMutations(taskId: string, projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: commentsKey(taskId) }),
      refreshLists(queryClient, projectId),
    ]);
  return {
    create: useMutation({
      mutationFn: (comment: CommentRequest) =>
        api<CommentInfo>(`/tasks/${taskId}/comments`, { method: "POST", body: comment }),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, comment }: { id: string; comment: CommentRequest }) =>
        api<CommentInfo>(`/comments/${id}`, { method: "PATCH", body: comment }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/comments/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

/** The archive of a project: done tasks that were put aside (A13). */
export function useArchive(projectId: string) {
  return useQuery({
    queryKey: archiveKey(projectId),
    queryFn: () => api<TaskSummary[]>(`/projects/${projectId}/archive`),
  });
}

/** Puts all done tasks of a project into the archive. */
export function useArchiveDone(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<ArchiveDoneResult>(`/projects/${projectId}/archive-done`, { method: "POST" }),
    onSuccess: () =>
      Promise.all(
        [boardKey(projectId), archiveKey(projectId), VIEWS_KEY].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

/** The trash of a project (A13). Only for people who may edit the project. */
export function useTrash(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: trashKey(projectId),
    queryFn: () => api<TrashedTask[]>(`/projects/${projectId}/trash`),
    enabled,
  });
}

/**
 * Brings a task back from the trash to where it lay (A13), and has everything that shows tasks
 * asked anew. Also the way back right after "In den Papierkorb" (V52), when the view of the
 * task is gone already.
 */
export async function restoreTask(
  queryClient: QueryClient,
  projectId: string,
  taskId: string,
): Promise<TaskDetails> {
  const task = await api<TaskDetails>(`/tasks/${taskId}/restore`, { method: "POST" });
  await Promise.all(
    [boardKey(projectId), archiveKey(projectId), trashKey(projectId), VIEWS_KEY].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
  return task;
}

/** After "Zusammenführen" (K14) and its way back: both tasks, their boards, archives and views. */
function afterMerge(queryClient: QueryClient, task: TaskDetails, sourceId: string) {
  queryClient.setQueryData(taskKey(task.id), task);
  return Promise.all(
    [["task", task.id, "comments"], taskKey(sourceId), ["board"], ["archive"], VIEWS_KEY].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/**
 * "Zusammenführen" (K14): the source goes into the target as the user confirmed it. The answer
 * carries the way back.
 */
export async function applyMerge(
  queryClient: QueryClient,
  targetId: string,
  sourceId: string,
  request: ApplyMergeRequest,
): Promise<MergeResult> {
  const result = await api<MergeResult>(`/ai/tasks/${targetId}/merge/${sourceId}/apply`, {
    method: "POST",
    body: request,
  });
  await afterMerge(queryClient, result.task, sourceId);
  return result;
}

/** Takes "Zusammenführen" of a moment ago back (G5): both tasks as they were. */
export async function undoMerge(
  queryClient: QueryClient,
  targetId: string,
  sourceId: string,
  before: MergeUndo,
): Promise<TaskDetails> {
  const task = await api<TaskDetails>(`/ai/tasks/${targetId}/merge/${sourceId}/undo`, {
    method: "POST",
    body: before,
  });
  await afterMerge(queryClient, task, sourceId);
  return task;
}

/**
 * Takes "Archivieren" of a moment ago back (G5): the task is back among the done ones of its
 * project. Works also when the task is no longer on the screen.
 */
export async function unarchiveTask(
  queryClient: QueryClient,
  taskId: string,
): Promise<TaskDetails> {
  const changes: UpdateTaskRequest = { archived: false };
  const task = await api<TaskDetails>(`/tasks/${taskId}`, { method: "PATCH", body: changes });
  await afterTaskUpdate(queryClient, task, changes);
  return task;
}

/**
 * The steps of "Aufräumen" (B11) on the server, each with the way back. They use the same
 * endpoints as the rest of the app, so the server checks the same rights. Afterwards
 * everything that shows the task asks anew.
 */
export type TidyWay = "left" | "right" | "down" | "up";

export async function tidyStep(
  queryClient: QueryClient,
  task: TaskSummary,
  way: TidyWay,
  tomorrow: string,
  timeOfDue: string | null,
): Promise<() => Promise<unknown>> {
  const refresh = () =>
    Promise.all([
      refreshLists(queryClient, task.projectId),
      queryClient.invalidateQueries({ queryKey: taskKey(task.id) }),
      queryClient.invalidateQueries({ queryKey: trashKey(task.projectId) }),
    ]);
  const patch = (changes: UpdateTaskRequest) =>
    api<TaskDetails>(`/tasks/${task.id}`, { method: "PATCH", body: changes });
  const back = (undo: () => Promise<unknown>) => async () => {
    await undo();
    await refresh();
  };
  if (way === "left") {
    await api<undefined>(`/tasks/${task.id}`, { method: "DELETE" });
    void refresh();
    return back(() => api<TaskDetails>(`/tasks/${task.id}/restore`, { method: "POST" }));
  }
  if (way === "right") {
    // A task that is in "Mein Tag" already stays there, also after "Rückgängig".
    const day = await api<{ tasks: readonly { id: string }[] }>("/my-day");
    if (day.tasks.some((entry) => entry.id === task.id)) return () => Promise.resolve();
    await api<unknown>("/my-day", { method: "POST", body: { taskId: task.id } });
    void refresh();
    return back(() => api<unknown>(`/my-day/${task.id}`, { method: "DELETE" }));
  }
  if (way === "down") {
    const before = task.dueDate === null ? null : { date: task.dueDate, time: timeOfDue };
    await patch({ due: { date: tomorrow, time: timeOfDue } });
    void refresh();
    return back(() => patch({ due: before }));
  }
  const before = task.priority;
  await patch({ priority: "HIGH" });
  void refresh();
  return back(() => patch({ priority: before }));
}

/** Restoring a task from the trash, or deleting it for good. */
export function useTrashMutations(projectId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all(
      [boardKey(projectId), archiveKey(projectId), trashKey(projectId), VIEWS_KEY].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  return {
    restore: useMutation({
      mutationFn: (taskId: string) => restoreTask(queryClient, projectId, taskId),
    }),
    purge: useMutation({
      mutationFn: (taskId: string) => api(`/trash/tasks/${taskId}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
  };
}

const relationsKey = (taskId: string) => ["task", taskId, "relations"] as const;

/** The relations of a task the user may see (A14). */
export function useRelations(taskId: string) {
  return useQuery({
    queryKey: relationsKey(taskId),
    queryFn: () => api<TaskRelationInfo[]>(`/tasks/${taskId}/relations`),
  });
}

/**
 * Adds and removes relations of a task (A14). The answer is the new list. The boards of both
 * tasks show their predecessors, so both are loaded anew, and the other task's relations too.
 */
export function useRelationMutations(task: { id: string; projectId: string }) {
  const queryClient = useQueryClient();
  const settle = (list: TaskRelationInfo[], otherTaskId: string, otherProjectId: string) => {
    queryClient.setQueryData(relationsKey(task.id), list);
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: relationsKey(otherTaskId) }),
      queryClient.invalidateQueries({ queryKey: ["board", task.projectId] }),
      queryClient.invalidateQueries({ queryKey: ["board", otherProjectId] }),
    ]);
  };
  return {
    create: useMutation({
      mutationFn: (input: CreateRelationRequest & { projectId: string }) =>
        api<TaskRelationInfo[]>(`/tasks/${task.id}/relations`, {
          method: "POST",
          body: { kind: input.kind, taskId: input.taskId },
        }),
      onSuccess: (list, input) => settle(list, input.taskId, input.projectId),
    }),
    remove: useMutation({
      mutationFn: (relation: TaskRelationInfo) =>
        api<TaskRelationInfo[]>(`/tasks/${task.id}/relations/${relation.id}`, {
          method: "DELETE",
        }),
      onSuccess: (list, relation) => settle(list, relation.task.id, relation.task.projectId),
    }),
  };
}

/** The current user's own reminders on a task (A4). */
export function useReminders(taskId: string) {
  return useQuery({
    queryKey: remindersKey(taskId),
    queryFn: () => api<ReminderInfo[]>(`/tasks/${taskId}/reminders`),
  });
}

export function useReminderMutations(taskId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: remindersKey(taskId) });
  return {
    create: useMutation({
      mutationFn: (reminder: CreateReminderRequest) =>
        api<ReminderInfo>(`/tasks/${taskId}/reminders`, { method: "POST", body: reminder }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/reminders/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}
