import type { AutomationActionKind, RuleDate, RuleTriggerKind } from "./automation.js";
import type { UserSummary } from "./directory.js";
import type { ProjectColor, ProjectKind, ProjectVisibility } from "./projects.js";
import type { TaskPriority } from "./tasks.js";

// Export (F1, spec 4.7): per project and in all, as CSV and as JSON. "In all" is
// everything the signed-in user can read: never more than the interface shows them.

export const EXPORT_FORMATS = ["csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Most tasks one export holds; more than that is refused instead of filling the memory. */
export const EXPORT_MAX_TASKS = 50_000;

/** A task in the JSON export, with everything that belongs to it except the files. */
export interface ExportTask {
  readonly id: string;
  readonly title: string;
  /** Markdown. */
  readonly description: string;
  /** The name of the column the task lies in. */
  readonly column: string;
  readonly done: boolean;
  readonly doneAt: string | null;
  /** Calendar day ("YYYY-MM-DD"), or null. */
  readonly dueDate: string | null;
  /** The exact instant (ISO string) when a time of day is set. */
  readonly dueAt: string | null;
  /** The day the work begins ("YYYY-MM-DD"), or null (A3). */
  readonly startDate: string | null;
  /** The hard deadline ("YYYY-MM-DD", A20); missing in exports from before 1.14.0. */
  readonly deadline?: string | null;
  /** True for a milestone (C14). */
  readonly milestone: boolean;
  /** The progress in percent that applies (A18). */
  readonly progress: number;
  /** True when the progress is set by hand. */
  readonly progressSet: boolean;
  /** The estimate in minutes (A16); missing in exports from before 1.8.0. */
  readonly estimateMinutes?: number | null;
  /** Values of own fields (A15) by the name of the field, a choice by the name of its value. */
  readonly fields?: Readonly<Record<string, string | number>>;
  /** The other projects of this export the task stands in too (A17), by id. */
  readonly alsoIn?: readonly string[];
  /**
   * Set when the task belongs to another project and stands in this one too (A17): the id of
   * its own project when the exporting user sees it, else null. Such a task has no own fields
   * here; it is exported once, under the first project of the export it stands in.
   */
  readonly homeProjectId?: string | null;
  /** The time spent (A16), oldest first, with the name of who spent it. */
  readonly timeEntries?: readonly {
    readonly person: string;
    readonly day: string;
    readonly minutes: number;
    readonly note: string | null;
  }[];
  readonly priority: TaskPriority;
  readonly starred: boolean;
  /** Names of the people responsible. */
  readonly assignees: readonly string[];
  readonly labels: readonly string[];
  /** The customer that applies: the task's own one, else the project's. */
  readonly customer: string | null;
  /** The rule of the repetition as it is stored, or null. */
  readonly recurrence: unknown;
  readonly subtasks: readonly {
    readonly title: string;
    readonly done: boolean;
    readonly minutes: number | null;
  }[];
  readonly comments: readonly {
    readonly author: string;
    readonly body: string;
    readonly createdAt: string;
    readonly editedAt: string | null;
  }[];
  /** Approvals (D13), oldest first. */
  readonly approvals: readonly {
    readonly state: string;
    readonly askedBy: string;
    readonly decider: string;
    readonly question: string;
    readonly remark: string;
    readonly askedAt: string;
    readonly closedAt: string | null;
  }[];
  /** Files and links by name. The files themselves are not part of an export. */
  readonly attachments: readonly {
    readonly kind: "FILE" | "LINK";
    readonly name: string;
    readonly url: string | null;
    /** Bytes; files only. */
    readonly size: number | null;
    /** The cover picture of the card (C15). */
    readonly cover?: boolean;
  }[];
  readonly creator: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Set while the task is in the archive. Tasks in the trash are not exported. */
  readonly archivedAt: string | null;
}

/**
 * An action of a button or rule (E3, E4) in the export: names instead of ids, each only for
 * the kinds that need it. A name is null when what it named is gone.
 */
export interface ExportAutomationAction {
  readonly kind: AutomationActionKind;
  /** ASSIGN: the person. */
  readonly person?: string | null;
  /** ADD_LABEL, REMOVE_LABEL: the label. */
  readonly label?: string | null;
  /** SET_PRIORITY. */
  readonly priority?: TaskPriority;
  /** MOVE_TO_COLUMN: the column of this project. */
  readonly column?: string | null;
  /** SET_DUE: due so many days after the day the action runs. */
  readonly days?: number;
  /** COMMENT: the text. */
  readonly body?: string;
}

/** What sets a rule off (E3) in the export, like an action: names instead of ids. */
export interface ExportRuleTrigger {
  readonly kind: RuleTriggerKind;
  /** LABEL_ADDED: the label. */
  readonly label?: string | null;
  /** ASSIGNED: the person; missing with `anybody`. */
  readonly person?: string | null;
  /** ASSIGNED: anybody who becomes responsible. */
  readonly anybody?: true;
  /** MOVED_TO_COLUMN, UNCHANGED, WEEKLY: the column of this project. */
  readonly column?: string | null;
  /** UNCHANGED, WEEKLY: in every column. */
  readonly anyColumn?: true;
  /** PRIORITY_SET. */
  readonly priority?: TaskPriority;
  /** BEFORE_DATE: the due date or the hard deadline. */
  readonly date?: RuleDate;
  /** BEFORE_DATE, UNCHANGED: how many days. */
  readonly days?: number;
  /** WEEKLY: 1 for Monday to 7 for Sunday. */
  readonly weekday?: number;
}

export interface ExportProject {
  readonly id: string;
  readonly name: string;
  readonly kind: ProjectKind;
  readonly visibility: ProjectVisibility;
  readonly owner: UserSummary;
  readonly customer: string | null;
  readonly archivedAt: string | null;
  /**
   * The project this one lies under (C9), when that one is part of the same export; else
   * null. An export never names a project it does not hold.
   */
  readonly parentId: string | null;
  /** The colour of the project (C15), or null. */
  readonly color?: ProjectColor | null;
  readonly createdAt: string;
  /** The columns from left to right. */
  readonly columns: readonly {
    readonly name: string;
    readonly done: boolean;
    /** At most so many open cards (C13), or null. */
    readonly limit?: number | null;
  }[];
  /** Own fields (A15) in their order, with the values of a choice; missing before 1.8.0. */
  readonly fields?: readonly {
    readonly name: string;
    readonly kind: string;
    readonly options: readonly string[];
  }[];
  /** The notes (C19) by title, with the ids of their tasks in this export; missing before 1.15.0. */
  readonly notes?: readonly {
    readonly title: string;
    /** Markdown. */
    readonly body: string;
    readonly tasks: readonly string[];
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
  /** The tasks column by column, in the order of the board. */
  readonly tasks: readonly ExportTask[];
  /** Buttons (E4) in their order; missing before 1.9.0. */
  readonly buttons?: readonly {
    readonly name: string;
    readonly steps: readonly ExportAutomationAction[];
  }[];
  /** Rules (E3) in their order; missing before 1.9.0. The form (E5) is not part of it. */
  readonly rules?: readonly {
    readonly name: string;
    readonly enabled: boolean;
    /** Null for a rule whose trigger this version does not know. */
    readonly trigger: ExportRuleTrigger | null;
    readonly actions: readonly ExportAutomationAction[];
  }[];
}

/** The JSON export. */
/** A relation between two tasks of the export (A14), as it is stored: from the first one. */
export interface ExportRelation {
  readonly fromTaskId: string;
  readonly toTaskId: string;
  /** BLOCKS: the first is a predecessor of the second. RELATES. DUPLICATES: a duplicate. */
  readonly type: "BLOCKS" | "RELATES" | "DUPLICATES";
}

export interface ExportFile {
  readonly version: 1;
  readonly exportedAt: string;
  readonly exportedBy: UserSummary;
  readonly projects: readonly ExportProject[];
  /** Relations between tasks that are both in this export (A14). */
  readonly relations: readonly ExportRelation[];
}
