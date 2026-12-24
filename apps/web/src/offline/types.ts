import type { CreateTaskRequest } from "@hakerl/shared";

/** The answer of the server to one address, kept on this device (H2). */
export interface StoredAnswer {
  /** The address below /api, e.g. "/my-day". */
  readonly path: string;
  /** Whose answer it is: nobody else is ever shown it. */
  readonly userId: string;
  /** When it came, in milliseconds. */
  readonly at: number;
  readonly data: unknown;
}

/** Why the server refused an entry of the outbox. */
export interface Problem {
  readonly status: number;
  readonly code: string;
}

interface EntryBase {
  readonly id: string;
  readonly userId: string;
  /** When it was made, in milliseconds: the outbox is sent in this order. */
  readonly at: number;
  /** Set when the server refused it. It stays until the user decides. */
  readonly problem?: Problem;
}

/** A task that was made without a connection. Its id is also the key it is sent with. */
export interface NewTaskEntry extends EntryBase {
  readonly kind: "create";
  readonly projectId: string;
  readonly body: CreateTaskRequest;
  /** The day it was put on "Mein Tag" for ("YYYY-MM-DD"). */
  readonly myDay?: string;
  /** It was ticked off before it was sent. */
  readonly done?: boolean;
}

/** A task of the server that was ticked off or opened again without a connection. */
export interface DoneEntry extends EntryBase {
  readonly kind: "done";
  readonly taskId: string;
  readonly title: string;
  readonly done: boolean;
}

export type OutboxEntry = NewTaskEntry | DoneEntry;

/** Where answers and outbox lie: IndexedDB in the browser, plain memory in tests. */
export interface OfflineStore {
  answer: (path: string) => Promise<StoredAnswer | undefined>;
  answers: () => Promise<StoredAnswer[]>;
  putAnswer: (answer: StoredAnswer) => Promise<void>;
  dropAnswer: (path: string) => Promise<void>;
  clearAnswers: () => Promise<void>;
  /** The outbox of everybody who uses this browser, oldest first. */
  entries: () => Promise<OutboxEntry[]>;
  putEntry: (entry: OutboxEntry) => Promise<void>;
  dropEntry: (id: string) => Promise<void>;
}
