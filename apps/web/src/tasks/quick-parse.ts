import {
  hasProjectRole,
  languageOf,
  parseQuickEntry,
  type QuickEntry,
  type QuickPart,
  timeInZone,
  type UserSummary,
} from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { useUser } from "@/auth/user-context";
import { useToday } from "@/lib/use-today";
import { useProjects } from "@/projects/queries";

import type { FailedEntry } from "@/lib/use-quick-entry";

interface ParseOptions {
  /** Where the task goes: a project or list, or null for the inbox. */
  readonly target: string | null;
  /** Whether "#Projekt" may choose where the task goes (not in a list or on a board). */
  readonly withProjects: boolean;
}

/**
 * Reads a line of quick entry (B4) as it is typed: the parts it understands and the title
 * that is left. "#Projekt" names the projects the user may write into, "@Person" the people
 * with access to where the task goes: the project named in the line, else the target. The
 * people are asked for only once an "@" is typed.
 */
export function useQuickParse(text: string, keep: readonly string[], options: ParseOptions) {
  const user = useUser();
  const { i18n } = useTranslation();
  const language = languageOf(i18n.language);
  const today = useToday();
  const projects = useProjects();
  const writable = options.withProjects
    ? (projects.data ?? []).filter(
        (project) => project.kind !== "INBOX" && hasProjectRole(project.role, "EDIT"),
      )
    : [];
  const now = timeInZone(new Date(), user.timezone);
  const first = parseQuickEntry(text, { language, today, now, projects: writable, keep });
  const place = first.projectId ?? options.target;
  const people = useQuery({
    queryKey: ["projects", place, "people"],
    queryFn: () => api<UserSummary[]>(`/projects/${place ?? ""}/people`),
    enabled: place !== null && text.includes("@"),
  });
  // The inbox is the user's own: nobody else can be responsible there.
  const self: UserSummary = { id: user.id, name: user.name, initials: user.initials };
  const named = place === null ? [self] : (people.data ?? []);
  return parseQuickEntry(text, { language, today, now, projects: writable, people: named, keep });
}

/**
 * A field for several tasks one after the other, read as quick entry (B4). Like
 * `useQuickEntry`, the field is free again the moment a task is sent; a task the server
 * refuses comes back. Parts the user turned down stay in the title.
 *
 * @param send stores one task as read; rejects when the server refuses it
 */
export function useParsedEntry(
  send: (entry: QuickEntry) => Promise<unknown>,
  options: ParseOptions,
) {
  const [text, setText] = useState("");
  const [keep, setKeep] = useState<string[]>([]);
  const [failed, setFailed] = useState<FailedEntry | null>(null);
  const parsed = useQuickParse(text, keep, options);
  const submit = () => {
    const wanted = text.trim();
    if (!wanted) return;
    const entry = parsed;
    setText("");
    setKeep([]);
    setFailed(null);
    send(entry).catch((error: unknown) => {
      setText((current) => (current === "" ? wanted : current));
      setFailed({ text: wanted, error });
    });
  };
  return {
    text,
    setText: (next: string) => {
      setText(next);
      // An empty field starts again: nothing is turned down any more.
      if (next.trim() === "") setKeep([]);
    },
    submit,
    failed,
    parsed,
    /** Turns a part down: its words stay in the title. */
    dismiss: (part: QuickPart) => {
      setKeep((current) => [...current, part.text]);
    },
  };
}

/** What a line read as quick entry adds to a new task: only the parts that were found. */
export function entryBody(entry: QuickEntry) {
  return {
    title: entry.title,
    ...(entry.due ? { due: { date: entry.due.date, time: entry.due.time } } : {}),
    ...(entry.priority ? { priority: entry.priority } : {}),
    ...(entry.assigneeIds.length > 0 ? { assigneeIds: [...entry.assigneeIds] } : {}),
  };
}
