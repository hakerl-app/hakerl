import {
  fitDescription,
  fitTitle,
  hasProjectRole,
  languageOf,
  parseQuickEntry,
  PASTE_LINES_MAX,
  type ProjectInfo,
  type QuickEntry,
  timeInZone,
  type UserSummary,
} from "@hakerl/shared";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { useUser } from "@/auth/user-context";
import { useOfferUndo } from "@/layout/undo-context";
import { useToday } from "@/lib/use-today";
import { INBOX_KEY, useProjects } from "@/projects/queries";
import { trashTasks } from "@/selection/queries";

import type { PasteAt } from "./pasted-lines";
import { entryBody } from "./quick-parse";

/** A pasted line as it would become a task (B8, plan step 3). */
export interface PastedTask {
  /** The line as pasted, after the rules of `pastedLines`. */
  readonly line: string;
  /** What quick entry read in it; with "Angaben erkennen" off, the line is only a title. */
  readonly entry: QuickEntry;
  /** The title, cut to 300 characters at a space where the line is longer. */
  readonly title: string;
  /** Where the title had to be cut: then the whole line, within its limit. */
  readonly description: string | null;
}

/** Where the tasks go and what "#Projekt" may do, as for the field they were pasted into. */
export interface PasteOptions {
  /** A project or list, or null for the inbox. */
  readonly target: string | null;
  /** Whether "#Projekt" may choose where a task goes (only "Neue Aufgabe" and "Mein Tag"). */
  readonly withProjects: boolean;
}

/** What the sentence below the title names: a list, a column of a board, or today. */
export type PastePlace =
  | { readonly kind: "list" }
  | { readonly kind: "column"; readonly column: string }
  | { readonly kind: "today" };

const plain = (line: string): QuickEntry => ({
  title: line,
  due: null,
  projectId: null,
  assigneeIds: [],
  priority: null,
  parts: [],
});

/**
 * Reads every pasted line as quick entry (B4) with the same context as typing in that field:
 * "#Projekt" names the projects the user may write into, "@Person" the people with access to
 * where that line goes. The people of a place are asked for once, and only when a line has "@".
 */
export function usePastedTasks(
  lines: readonly string[],
  options: PasteOptions,
  recognize: boolean,
): PastedTask[] {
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
  const placeOf = (line: string) =>
    (recognize
      ? parseQuickEntry(line, { language, today, now, projects: writable }).projectId
      : null) ?? options.target;
  const places = [
    ...new Set(
      recognize
        ? lines.flatMap((line) => {
            const place = placeOf(line);
            return line.includes("@") && place !== null ? [place] : [];
          })
        : [],
    ),
  ];
  const people = useQueries({
    queries: places.map((place) => ({
      queryKey: ["projects", place, "people"],
      queryFn: () => api<UserSummary[]>(`/projects/${place}/people`),
    })),
  });
  const peopleOf = new Map(places.map((place, index) => [place, people[index]?.data ?? []]));
  // The inbox is the user's own: nobody else can be responsible there.
  const self: UserSummary = { id: user.id, name: user.name, initials: user.initials };
  return lines.map((line) => {
    const place = placeOf(line);
    const entry = recognize
      ? parseQuickEntry(line, {
          language,
          today,
          now,
          projects: writable,
          people: place === null ? [self] : (peopleOf.get(place) ?? []),
        })
      : plain(line);
    const title = fitTitle(entry.title);
    return {
      line,
      entry,
      title: title.text,
      description: title.cut ? fitDescription(line).text : null,
    };
  });
}

/** The sentence below the title of the question: where every line goes. */
export function usePasteWhere(target: string | null, place: PastePlace): string {
  const { t } = useTranslation();
  const projects = useProjects();
  const queryClient = useQueryClient();
  const inbox = queryClient.getQueryData<ProjectInfo>(INBOX_KEY);
  const toInbox = target === null || target === inbox?.id;
  const name = projects.data?.find((project) => project.id === target)?.name ?? "";
  switch (place.kind) {
    case "today":
      return toInbox ? t("paste.where.myDayInbox") : t("paste.where.myDay", { name });
    case "column":
      return t("paste.where.column", { name, column: place.column });
    case "list":
      return toInbox ? t("paste.where.inbox") : t("paste.where.list", { name });
  }
}

export interface PasteSetup {
  /** The pasted lines. */
  readonly lines: readonly string[];
  readonly options: PasteOptions;
  /** What the sentence below the title names. */
  readonly place: PastePlace;
  /** How many tasks fit: on "Mein Tag" the free places of the day. At most 100. */
  readonly room?: number;
  /** Makes one task; resolves with it, rejects with the reason of the server. */
  readonly create: (task: PastedTask) => Promise<{ id: string }>;
  /** Closes without making anything more: "Abbrechen" or Escape. */
  readonly onCancel: () => void;
  /** Closes after every line became a task. */
  readonly onDone: () => void;
  /** "Als eine Zeile einfügen": the lines joined by spaces, for the field. */
  readonly onInsertAsLine: (text: string) => void;
}

/**
 * The question before pasted lines become tasks (B8): the lines as tasks, the switch "Angaben
 * erkennen", and the run that makes them one after the other, in order. It lives while the
 * question shows; a new paste is a new question.
 */
export function usePasteLines(setup: PasteSetup) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const [recognize, setRecognize] = useState(true);
  // How many lines are tasks already; the run goes on from here after a stop or a refusal.
  const [next, setNext] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const stopping = useRef(false);
  const created = useRef<string[]>([]);
  const tasks = usePastedTasks(setup.lines, setup.options, recognize);
  const where = usePasteWhere(setup.options.target, setup.place);
  const lines = setup.lines.length;
  const rest = tasks.slice(next);
  const room = Math.min(PASTE_LINES_MAX, setup.room ?? PASTE_LINES_MAX);
  // The lines still to make against the room left: on "Mein Tag" each made line takes a place,
  // so after a stop or a refusal the rest is measured, not all the lines.
  const tooMany = rest.length > room;
  const isStopping = () => stopping.current;

  /** Offers "Rückgängig" for every task made so far: all go into the trash at once. */
  const offerTakeBack = () => {
    const ids = [...created.current];
    created.current = [];
    if (ids.length === 0) return;
    offerUndo({
      text: t("paste.created", { count: ids.length }),
      undo: () => trashTasks(queryClient, ids),
    });
  };

  const run = async () => {
    if (running || tooMany || rest.length === 0) return;
    setRunning(true);
    setError(null);
    stopping.current = false;
    let done = next;
    for (const task of rest) {
      if (isStopping()) break;
      try {
        const made = await setup.create(task);
        created.current.push(made.id);
        done += 1;
        setNext(done);
      } catch (failure: unknown) {
        setError(failure);
        setRunning(false);
        return;
      }
    }
    setRunning(false);
    if (done >= lines) {
      offerTakeBack();
      setup.onDone();
    }
  };

  const cancel = () => {
    if (running) {
      // "Anhalten": the line on its way still becomes a task, then the run stops.
      stopping.current = true;
      return;
    }
    offerTakeBack();
    setup.onCancel();
  };

  return {
    rest,
    next,
    lines,
    room,
    tooMany,
    running,
    error,
    recognize,
    setRecognize,
    run,
    cancel,
    title: t("paste.title", { count: rest.length }),
    where,
    options: setup.options,
    insertAsLine: () => {
      setup.onInsertAsLine(setup.lines.join(" "));
    },
  };
}

export type PasteState = ReturnType<typeof usePasteLines>;

/** What a pasted line sends to make its task: the parts quick entry found, title, description. */
export function pastedBody(task: PastedTask) {
  return {
    ...entryBody(task.entry),
    title: task.title,
    ...(task.description !== null ? { description: task.description } : {}),
  };
}

/** The text of the field with the lines put in as one line where the cursor was (B8). */
export function insertAsLine(at: PasteAt, text: string, max = 300): string {
  const room = Math.max(0, max - (at.value.length - (at.end - at.start)));
  return `${at.value.slice(0, at.start)}${text.slice(0, room)}${at.value.slice(at.end)}`;
}
