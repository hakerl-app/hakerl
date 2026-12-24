import {
  type CreateNoteRequest,
  type NoteInfo,
  type NoteSummary,
  type TaskNote,
  type TrashedNote,
  type UpdateNoteRequest,
} from "@hakerl/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { VIEWS_KEY } from "@/tasks/queries";

// Notes (C19). Everything of a project lies under one key, so a live event refreshes the list,
// the open note and the trash together; the notes of a task lie under the key of the task.

const notesKey = (projectId: string) => ["project", projectId, "notes"] as const;
const noteKey = (projectId: string, id: string) => [...notesKey(projectId), "note", id] as const;
const trashKey = (projectId: string) => [...notesKey(projectId), "trash"] as const;
const taskNotesKey = (taskId: string) => ["task", taskId, "notes"] as const;

export function useNotes(projectId: string, enabled = true) {
  return useQuery({
    queryKey: [...notesKey(projectId), "list"],
    queryFn: () => api<NoteSummary[]>(`/projects/${projectId}/notes`),
    enabled,
  });
}

export function useNote(projectId: string, id: string) {
  return useQuery({
    queryKey: noteKey(projectId, id),
    queryFn: () => api<NoteInfo>(`/notes/${id}`),
  });
}

export function useNotesTrash(projectId: string) {
  return useQuery({
    queryKey: trashKey(projectId),
    queryFn: () => api<TrashedNote[]>(`/projects/${projectId}/notes/trash`),
  });
}

export function useTaskNotes(taskId: string) {
  return useQuery({
    queryKey: taskNotesKey(taskId),
    queryFn: () => api<TaskNote[]>(`/tasks/${taskId}/notes`),
  });
}

/** Puts the answer in place and has everything else that names the note asked anew. */
function settle(queryClient: QueryClient, note: NoteInfo, taskIds: readonly string[] = []) {
  queryClient.setQueryData(noteKey(note.projectId, note.id), note);
  const others = [...note.tasks.map((task) => task.id), ...taskIds];
  return Promise.all(
    [
      [...notesKey(note.projectId), "list"],
      trashKey(note.projectId),
      [...VIEWS_KEY, "search"],
      ...others.map(taskNotesKey),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

/** Brings a note back from the trash, from there or right after it went (G5). */
export async function restoreNote(queryClient: QueryClient, id: string): Promise<NoteInfo> {
  const note = await api<NoteInfo>(`/notes/${id}/restore`, { method: "POST" });
  await settle(queryClient, note);
  return note;
}

export function useNoteMutations(projectId: string) {
  const queryClient = useQueryClient();
  return {
    create: useMutation({
      mutationFn: (body: CreateNoteRequest) =>
        api<NoteInfo>(`/projects/${projectId}/notes`, { method: "POST", body }),
      onSuccess: (note) => settle(queryClient, note),
    }),
    save: useMutation({
      mutationFn: ({ id, ...body }: UpdateNoteRequest & { id: string }) =>
        api<NoteInfo>(`/notes/${id}`, { method: "PATCH", body }),
      onSuccess: (note) => settle(queryClient, note),
      // Somebody was faster: the page shows both texts once the newer one is there.
      onError: (_error, { id }) =>
        queryClient.invalidateQueries({ queryKey: noteKey(projectId, id) }),
    }),
    remove: useMutation({
      mutationFn: (note: NoteInfo) => api<undefined>(`/notes/${note.id}`, { method: "DELETE" }),
      onSuccess: (_answer, note) => {
        // The page is on its way to the list: nothing may ask for the note once more.
        queryClient.removeQueries({ queryKey: noteKey(projectId, note.id) });
        return Promise.all(
          [
            [...notesKey(projectId), "list"],
            trashKey(projectId),
            [...VIEWS_KEY, "search"],
            ...note.tasks.map((task) => taskNotesKey(task.id)),
          ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        );
      },
    }),
    restore: useMutation({ mutationFn: (id: string) => restoreNote(queryClient, id) }),
  };
}

/** Linking a note with a task, from either side. */
export function useNoteLinks() {
  const queryClient = useQueryClient();
  const change = (method: "PUT" | "DELETE") => ({
    mutationFn: ({ noteId, taskId }: { noteId: string; taskId: string }) =>
      api<NoteInfo>(`/notes/${noteId}/tasks/${taskId}`, { method }),
    onSuccess: (note: NoteInfo, { taskId }: { taskId: string }) =>
      settle(queryClient, note, [taskId]),
  });
  return { link: useMutation(change("PUT")), unlink: useMutation(change("DELETE")) };
}
