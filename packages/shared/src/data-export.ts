/**
 * The information of a user about the data Hakerl keeps on them (I6, spec 4.17):
 * `GET /api/me/data-export`, and `pnpm cli user:data-export` on the server. One JSON file.
 *
 * Contents of tasks stand only where the user can still read the task; otherwise an entry
 * keeps its id, its kind and its time and says `withheld: true`. Secrets never appear: no
 * password hash, no secret of the second factor, no token or address in plain text.
 */
export const DATA_EXPORT_FORMAT = "hakerl-data-export-1";

/** An entry about a task the user can no longer read: id, kind and time only. */
export interface DataExportWithheld {
  readonly id: string;
  readonly createdAt: string;
  readonly withheld: true;
}

/** A task the user can read, as a reference: no whole tasks here (the export F1 has them). */
export interface DataExportTaskRef {
  readonly id: string;
  readonly title: string;
  readonly project: { readonly id: string; readonly name: string };
}

/** A project as a reference; the name only while the user can see the project. */
export interface DataExportProjectRef {
  readonly id: string;
  readonly name: string | null;
}

export type DataExportEntry<T> = (T & { readonly withheld?: never }) | DataExportWithheld;

export interface DataExport {
  readonly format: typeof DATA_EXPORT_FORMAT;
  readonly exportedAt: string;
  readonly account: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly initials: string;
    readonly role: "ADMIN" | "MEMBER";
    readonly timezone: string;
    readonly timezoneChangedAt: string | null;
    readonly mustChangePassword: boolean;
    readonly disabledAt: string | null;
    readonly lockedUntil: string | null;
    readonly failedLogins: number;
    readonly twoFactorSince: string | null;
    readonly recoveryCodesLeft: number;
    readonly createdAt: string;
    readonly updatedAt: string;
  };
  /** What the account is connected to (F2, F6). */
  readonly connections: {
    /** The Microsoft account that signs in here: its fixed id and its address. */
    readonly microsoft: {
      readonly id: string;
      readonly name: string | null;
      readonly linkedAt: string | null;
    } | null;
    /** The own address for tasks by e-mail; of its key only the last four signs. */
    readonly mailAddress: { readonly keyHint: string } | null;
  };
  readonly settings: {
    readonly language: string;
    readonly themeTemplate: string;
    readonly themeMode: string;
    readonly themeBackground: string;
    readonly themeBlur: string;
    readonly effects: boolean;
    readonly sounds: boolean;
    readonly afterHoursGuard: boolean;
    readonly singleKeyShortcuts: boolean;
    readonly aiTone: string;
    readonly emailMode: string;
    readonly weekMail: boolean;
    readonly notifications: readonly {
      readonly type: string;
      readonly inApp: boolean;
      readonly email: boolean;
      readonly push: boolean;
      readonly teams: boolean;
    }[];
  };
  readonly sessions: readonly {
    readonly createdAt: string;
    readonly lastUsedAt: string;
    readonly ip: string | null;
    readonly userAgent: string | null;
  }[];
  readonly pushDevices: readonly {
    readonly label: string | null;
    /** The push service, e.g. "fcm.googleapis.com"; the address itself is a secret. */
    readonly service: string;
    readonly createdAt: string;
    readonly lastSuccessAt: string | null;
  }[];
  readonly teams: readonly { readonly id: string; readonly name: string }[];
  /** Projects shared with the user in person, with the role. */
  readonly shares: readonly { readonly project: DataExportProjectRef; readonly role: string }[];
  readonly folders: readonly {
    readonly id: string;
    readonly name: string;
    readonly position: number;
    readonly collapsed: boolean;
    readonly createdAt: string;
    readonly projectIds: readonly string[];
  }[];
  /** Projects, lists and the inbox the user owns; the trash included. */
  readonly projects: readonly {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly visibility: string;
    readonly parentId: string | null;
    /** The colour of the project (C15), or null. */
    readonly color: string | null;
    readonly tasks: number;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly archivedAt: string | null;
    readonly deletedAt: string | null;
  }[];
  readonly savedFilters: readonly {
    readonly id: string;
    readonly name: string;
    readonly projectId: string | null;
    readonly filter: unknown;
    readonly grouping: string;
    readonly view: string | null;
    readonly pinned: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
  readonly favorites: readonly {
    readonly project: DataExportProjectRef;
    readonly createdAt: string;
  }[];
  readonly templates: readonly {
    readonly id: string;
    readonly kind: "TASK" | "PROJECT";
    readonly name: string;
    readonly visibility: string;
    readonly content: unknown;
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
  readonly myDay: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly day: string;
    /** The schedule (B14): minutes after midnight and the length, or null. */
    readonly start: number | null;
    readonly minutes: number | null;
    readonly task: DataExportTaskRef;
  }>[];
  readonly reminders: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly kind: string;
    readonly offsetMinutes: number | null;
    readonly remindAt: string | null;
    readonly status: string;
    readonly handledAt: string | null;
    readonly task: DataExportTaskRef;
  }>[];
  readonly notifications: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly type: string;
    readonly title: string;
    readonly readAt: string | null;
    readonly task: DataExportTaskRef | null;
    readonly project: DataExportProjectRef | null;
  }>[];
  readonly aiCalls: readonly {
    readonly createdAt: string;
    readonly function: string;
    readonly model: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costUsd: string;
    readonly outcome: string;
    readonly projectId: string | null;
  }[];
  readonly apiTokens: readonly {
    readonly name: string;
    /** The last characters, as the settings show them. */
    readonly hint: string;
    readonly readOnly: boolean;
    readonly createdAt: string;
    readonly lastUsedAt: string | null;
    readonly expiresAt: string;
  }[];
  readonly calendarFeed: {
    readonly scope: string;
    readonly createdAt: string;
    readonly lastFetchedAt: string | null;
  } | null;
  /** Passkeys (I13): never the key itself. */
  readonly passkeys: readonly {
    readonly id: string;
    readonly name: string;
    readonly createdAt: string;
    readonly lastUsedAt: string | null;
  }[];
  /** Calendars of other programs (F8): never the address. */
  readonly externalCalendars: readonly {
    readonly id: string;
    readonly name: string;
    readonly host: string;
    readonly createdAt: string;
    readonly fetchedAt: string | null;
  }[];
  readonly webhooks: readonly {
    readonly id: string;
    readonly host: string;
    readonly hint: string;
    readonly projectId: string | null;
    readonly events: readonly string[];
    readonly active: boolean;
    readonly failures: number;
    readonly disabledAt: string | null;
    readonly lastSuccessAt: string | null;
    readonly lastError: string | null;
    readonly createdAt: string;
  }[];
  /** Entries of the audit log (I5) the user caused or that are about them. */
  readonly audit: readonly {
    readonly id: string;
    readonly createdAt: string;
    readonly kind: string;
    /** "actor": the user did it; "target": it was done to the user; "both". */
    readonly role: "actor" | "target" | "both";
    readonly ip: string | null;
    readonly userAgent: string | null;
    readonly details: unknown;
  }[];
  /** Tasks the user created. */
  readonly tasks: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly title: string;
    readonly done: boolean;
    readonly project: { readonly id: string; readonly name: string };
  }>[];
  readonly comments: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly editedAt: string | null;
    readonly body: string;
    readonly task: DataExportTaskRef;
  }>[];
  /** Notes (C19) the user made. */
  readonly notes: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly title: string;
    readonly body: string;
    readonly project: { readonly id: string; readonly name: string };
  }>[];
  /** Approvals (D13) the user asked for or was asked for. */
  readonly approvals: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly role: "ASKED" | "DECIDER";
    readonly state: string;
    /** The own words only: the question of who asked, the remark of who decided. */
    readonly text: string;
    readonly closedAt: string | null;
    readonly task: DataExportTaskRef;
  }>[];
  /** Comments of others that mention the user. */
  readonly mentions: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly task: DataExportTaskRef;
  }>[];
  /** Time the user spent on tasks (A16). */
  readonly time: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly day: string;
    readonly minutes: number;
    readonly note: string | null;
    readonly task: DataExportTaskRef;
  }>[];
  /** Tasks the user watches (D7). */
  readonly watching: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly task: DataExportTaskRef;
  }>[];
  /**
   * Tasks the user put into a further project (A17): the id is the task and the project. The
   * further project is named while the user sees it.
   */
  readonly placements?: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly task: DataExportTaskRef;
    readonly project: DataExportProjectRef;
  }>[];
  readonly attachments: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly kind: string;
    readonly name: string;
    readonly size: number | null;
    readonly contentType: string | null;
    readonly task: DataExportTaskRef;
  }>[];
  readonly relations: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly type: string;
    readonly from: DataExportTaskRef;
    readonly to: DataExportTaskRef;
  }>[];
  /** The user's entries in the history of tasks (A12). */
  readonly history: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly kind: string;
    readonly field: string | null;
    readonly before: unknown;
    readonly after: unknown;
    readonly task: DataExportTaskRef;
  }>[];
  /**
   * Requests sent through a form (E5); missing before 1.9.0. A form of a project the user
   * does not read is a reference with id and time only; the task only while the user reads it.
   */
  readonly formRequests?: readonly DataExportEntry<{
    readonly id: string;
    readonly createdAt: string;
    readonly form: { readonly title: string; readonly project: DataExportProjectRef };
    readonly task: DataExportTaskRef | null;
  }>[];
}
