import { z } from "zod";

import type { ApiErrorCode } from "./auth.js";
import { COLUMNS_PER_PROJECT } from "./columns.js";
import type { UserSummary } from "./directory.js";
import { calendarDateSchema } from "./due.js";
import { PROJECT_VISIBILITIES } from "./projects.js";
import { DESCRIPTION_MAX, TASK_PRIORITIES, type TaskDetails, type TaskPriority } from "./tasks.js";
import type { ViewTask } from "./views.js";

/**
 * The AI functions (spec 6.3):
 * - ELABORATE (K1): work out a task into steps, prerequisites, risks, fallback, effort
 * - PROJECT (K2): draft a project from a short description
 * - SUMMARY (K3): sum up description and comments of a task
 * - DAY_PLAN (K4): propose choice and order for "Mein Tag"
 * - PROJECT_EXTEND (K18): propose further tasks for a project or list that exists
 * - PROJECT_STATUS (K19): report how a project or list stands
 */
export const AI_FUNCTIONS = [
  "ELABORATE",
  "PROJECT",
  "SUMMARY",
  "DAY_PLAN",
  "SHRED",
  "RISK",
  "TASKS_TEXT",
  "TASKS_IMAGE",
  "MERGE",
  "HANDOVER",
  "PROJECT_EXTEND",
  "PROJECT_STATUS",
] as const;
export type AiFunction = (typeof AI_FUNCTIONS)[number];

/**
 * What a call in the log was for: one of the functions, or "Verbindung prüfen" (I12), which
 * has no model of its own but costs like any call.
 */
export const AI_CALL_FUNCTIONS = [...AI_FUNCTIONS, "CHECK"] as const;
export type AiCallFunction = (typeof AI_CALL_FUNCTIONS)[number];

/** What a model costs, in US dollars per million tokens. */
export interface AiModelPrice {
  readonly input: number;
  readonly output: number;
}

/** The web search of the AI (K10), as the admin sets it. */
export interface AiWebSearchSettings {
  /** "Websuche erlauben": off unless the admin turns it on. */
  readonly allowed: boolean;
  /** The most searches of one call. */
  readonly maxSearches: number;
  /** What Anthropic charges for a thousand searches, in US dollars. */
  readonly pricePerThousandUsd: number;
  /** Only results of these sites, e.g. "learn.microsoft.com"; empty means all. */
  readonly domains: readonly string[];
}

/**
 * The values a new installation starts with (spec 6.2). They only fill the settings
 * the first time these are read; from then on every call takes model, price and limits from
 * the settings, where the admin changes them.
 */
export const AI_DEFAULTS = {
  monthlyBudgetUsd: 20,
  dailyLimit: 30,
  perMinuteLimit: 6,
  maxInputChars: 8000,
  models: {
    ELABORATE: "claude-sonnet-5-5",
    PROJECT: "claude-sonnet-5-5",
    SUMMARY: "claude-haiku-5-5",
    DAY_PLAN: "claude-haiku-5-5",
    SHRED: "claude-haiku-5-5",
    RISK: "claude-sonnet-5-5",
    TASKS_TEXT: "claude-sonnet-5-5",
    TASKS_IMAGE: "claude-sonnet-5-5",
    MERGE: "claude-sonnet-5-5",
    HANDOVER: "claude-sonnet-5-5",
    PROJECT_EXTEND: "claude-sonnet-5-5",
    PROJECT_STATUS: "claude-sonnet-5-5",
  },
  prices: {
    "claude-sonnet-5-5": { input: 2, output: 10 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  },
  webSearch: { allowed: false, maxSearches: 3, pricePerThousandUsd: 10, domains: [] },
} as const satisfies {
  monthlyBudgetUsd: number;
  dailyLimit: number;
  perMinuteLimit: number;
  maxInputChars: number;
  models: Record<AiFunction, string>;
  prices: Record<string, AiModelPrice>;
  webSearch: AiWebSearchSettings;
};

/** From this share of the monthly budget on the admins are told (spec 6.2). */
export const AI_BUDGET_WARNING_SHARE = 0.8;

/**
 * Where the month stands against the budget: OK, WARNING from 80 %, REACHED from 100 %.
 * REACHED blocks every AI call until the month ends.
 */
export const AI_BUDGET_STATES = ["OK", "WARNING", "REACHED"] as const;
export type AiBudgetState = (typeof AI_BUDGET_STATES)[number];

/** The state of a month with this much spent. A budget of 0 is reached at once. */
export function aiBudgetState(spentUsd: number, budgetUsd: number): AiBudgetState {
  if (spentUsd >= budgetUsd) return "REACHED";
  return spentUsd >= budgetUsd * AI_BUDGET_WARNING_SHARE ? "WARNING" : "OK";
}

/** What a call costs in US dollars: tokens times the price of the model per million. */
export function aiCostUsd(
  tokens: { readonly input: number; readonly output: number },
  price: AiModelPrice,
): number {
  return (tokens.input * price.input + tokens.output * price.output) / 1_000_000;
}

/** What this many web searches cost in US dollars (K10). */
export function aiSearchCostUsd(searches: number, pricePerThousandUsd: number): number {
  return (searches * pricePerThousandUsd) / 1000;
}

/** The AI settings as the admin sees them (K6). The API key itself is never part of it. */
export interface AiSettingsInfo {
  /** The global switch. */
  readonly enabled: boolean;
  /** Whether a key is stored, and its last four characters to recognise it. */
  readonly hasKey: boolean;
  readonly keyHint: string | null;
  /** Whether the server has APP_SECRET; without it no key can be stored. */
  readonly secretConfigured: boolean;
  readonly monthlyBudgetUsd: number;
  /** Calls per user and day. */
  readonly dailyLimit: number;
  /** Calls per user and minute: the brake against a runaway script. */
  readonly perMinuteLimit: number;
  /** Text sent to the AI is cut to this many characters. */
  readonly maxInputChars: number;
  /** "Bilder an die KI erlauben" (K13, exception to K8): off unless the admin turns it on. */
  readonly allowImages: boolean;
  /** "Spracheingabe erlauben" (K12): the browser recognises speech, off unless turned on. */
  readonly allowVoice: boolean;
  readonly webSearch: AiWebSearchSettings;
  readonly models: Readonly<Record<AiFunction, string>>;
  readonly prices: Readonly<Record<string, AiModelPrice>>;
  /** The running calendar month (UTC), e.g. "2026-11", and what it has cost so far. */
  readonly month: string;
  readonly spentUsd: number;
  readonly budgetState: AiBudgetState;
}

/**
 * Why the AI cannot be used right now:
 * - OFF: switched off for the installation, or no key is stored
 * - PROJECT_OFF: switched off for this project
 * - BUDGET: the monthly budget is reached
 * - DAILY_LIMIT: the user has used up today's calls
 */
export const AI_BLOCKS = ["OFF", "PROJECT_OFF", "BUDGET", "DAILY_LIMIT"] as const;
export type AiBlock = (typeof AI_BLOCKS)[number];

/**
 * Whether the signed-in user can use the AI, for the installation or for one project.
 * With OFF and PROJECT_OFF the interface shows no AI button at all (spec 6.2).
 */
export interface AiStatus {
  readonly available: boolean;
  readonly blockedBy: AiBlock | null;
  /** Calls the user has left today. */
  readonly remainingToday: number;
  /** Whether the admin allows images to be sent to the AI (K13). */
  readonly images: boolean;
  /** Whether the admin allows speech input in the browser (K12). */
  readonly voice: boolean;
  /** Whether the admin allows the AI to search the web (K10). */
  readonly webSearch: boolean;
}

/** The AI switch of one project, and whether the asking user may change it. */
export interface ProjectAiInfo {
  readonly enabled: boolean;
  readonly canChange: boolean;
}

const modelId = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]*$/, "not a model name");
const price = z.number().min(0).max(100_000);

/** The most searches one call may be allowed, and the most sites the admin may list (K10). */
export const AI_WEB_SEARCHES_MAX = 10;
export const AI_WEB_DOMAINS_MAX = 100;
/**
 * A site as the search takes it: the domain without "https://", with a path if wanted;
 * its subdomains count as well.
 */
export const AI_WEB_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:\/[\w.~/-]*)?$/;

/** Changes to the AI settings; what is left out stays as it is. */
export const updateAiSettingsRequestSchema = z.strictObject({
  enabled: z.boolean().optional(),
  // Whole cents.
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).multipleOf(0.01).optional(),
  dailyLimit: z.number().int().min(1).max(10_000).optional(),
  perMinuteLimit: z.number().int().min(1).max(1000).optional(),
  maxInputChars: z.number().int().min(500).max(200_000).optional(),
  allowImages: z.boolean().optional(),
  allowVoice: z.boolean().optional(),
  /** The models to change; the functions left out keep theirs. */
  webSearch: z
    .strictObject({
      allowed: z.boolean().optional(),
      maxSearches: z.number().int().min(1).max(AI_WEB_SEARCHES_MAX).optional(),
      pricePerThousandUsd: price.optional(),
      domains: z
        .array(z.string().max(200).regex(AI_WEB_DOMAIN, "not a site"))
        .max(AI_WEB_DOMAINS_MAX)
        .optional(),
    })
    .optional(),
  models: z
    .strictObject({
      ELABORATE: modelId.optional(),
      PROJECT: modelId.optional(),
      SUMMARY: modelId.optional(),
      DAY_PLAN: modelId.optional(),
      SHRED: modelId.optional(),
      RISK: modelId.optional(),
      TASKS_TEXT: modelId.optional(),
      TASKS_IMAGE: modelId.optional(),
      MERGE: modelId.optional(),
      HANDOVER: modelId.optional(),
      PROJECT_EXTEND: modelId.optional(),
      PROJECT_STATUS: modelId.optional(),
    } satisfies Record<AiFunction, z.ZodType>)
    .optional(),
  prices: z
    .record(modelId, z.strictObject({ input: price, output: price }))
    .refine((prices) => Object.keys(prices).length <= 50, "too many models")
    .optional(),
});
export type UpdateAiSettingsRequest = z.infer<typeof updateAiSettingsRequestSchema>;

/** A new API key. It is stored encrypted and never given out again. */
export const setAiKeyRequestSchema = z.strictObject({
  apiKey: z.string().trim().min(20).max(500).regex(/^\S+$/, "must not contain blanks"),
});
export type SetAiKeyRequest = z.infer<typeof setAiKeyRequestSchema>;

/** The AI switch of a project (owner or admin). */
export const setProjectAiRequestSchema = z.strictObject({ enabled: z.boolean() });
export type SetProjectAiRequest = z.infer<typeof setProjectAiRequestSchema>;

/**
 * The answer of "Zusammenfassen" (K3, spec 6.3): a short version of at most five
 * sentences and the points that are still open. The names are those of the specification.
 */
export const aiSummarySchema = z.strictObject({
  kurzfassung: z.string().trim().min(1).max(4000),
  offenePunkte: z.array(z.string().trim().min(1).max(1000)).max(30),
});
export type AiSummary = z.infer<typeof aiSummarySchema>;

/**
 * The answer of "Aufgabe ausarbeiten" (K1, spec 6.3): a plan for the task. The names
 * are those of the specification.
 */
export const aiElaborationSchema = z.strictObject({
  zusammenfassung: z.string().trim().max(4000),
  /** The steps in working order: a title that names the doing, and a hint (may be empty). */
  schritte: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        hinweis: z.string().trim().max(1000),
      }),
    )
    .max(30),
  voraussetzungen: z.array(z.string().trim().min(1).max(1000)).max(30),
  risiken: z.array(z.string().trim().min(1).max(1000)).max(30),
  rueckfallplan: z.string().trim().max(4000),
  aufwand: z.string().trim().max(300),
});
export type AiElaboration = z.infer<typeof aiElaborationSchema>;

/** The answer of the model when it may search the web (K10): with the addresses it used. */
export const aiElaborationWithWebSchema = aiElaborationSchema.extend({
  quellen: z.array(z.string().max(2000)).max(50),
});

/** A page the AI found in the web and used (K10). The server has seen it in the results. */
export interface AiSource {
  readonly title: string;
  /** http or https, nothing else. */
  readonly url: string;
}
/** What "Aufgabe ausarbeiten" gives back: the plan, after a search in the web its sources. */
export type AiElaborationResult = AiElaboration & { readonly quellen?: readonly AiSource[] };

/** At most this many steps come back from "Schreddern" (K11). */
export const AI_SHRED_STEPS_MAX = 8;

/**
 * The answer of "Schreddern" (K11): small steps, each with the minutes it takes. The
 * prompt asks for four to seven; the server takes up to eight and refuses none.
 */
export const aiShredSchema = z.strictObject({
  schritte: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        minuten: z.number().int().min(5).max(120),
      }),
    )
    .min(1)
    .max(AI_SHRED_STEPS_MAX),
});
export type AiShred = z.infer<typeof aiShredSchema>;

/** What the user takes over from "Schreddern": the chosen steps, as they edited them. */
export const applyShredRequestSchema = z.strictObject({
  schritte: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        minuten: z.number().int().min(1).max(600).nullable(),
      }),
    )
    .min(1)
    .max(AI_SHRED_STEPS_MAX),
});
export type ApplyShredRequest = z.infer<typeof applyShredRequestSchema>;

/** At most this many hints come back from "Risiko-Check" (K15); the prompt asks for two or three. */
export const AI_RISK_HINTS_MAX = 3;

/** The answer of "Risiko-Check" (K15): stumbling blocks, why, and what to do about them. */
export const aiRiskSchema = z.strictObject({
  hinweise: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        begruendung: z.string().trim().max(1000),
        vorschlag: z.string().trim().max(1000),
      }),
    )
    .min(1)
    // A longer list is cut, not refused: the first ones are the most important.
    .max(10)
    .transform((hints) => hints.slice(0, AI_RISK_HINTS_MAX)),
});
export type AiRisk = z.infer<typeof aiRiskSchema>;

/** At most this many tasks come out of a text or an image (K12, K13). */
export const AI_TASKS_MAX = 20;
/** The longest text "Aufgaben aus Text" (K12) takes, in characters. */
export const AI_TASKS_TEXT_MAX = 20_000;

/** Body of POST /api/ai/tasks-from-text (K12): the text, and where the tasks would go. */
/** The longest wish of "Nachschärfen" (K9), in characters. */
export const AI_REFINE_MAX = 300;
/** The longest earlier suggestion sent back with a wish, as JSON. */
export const AI_REFINE_PREVIOUS_MAX = 20_000;

/**
 * "Nachschärfen" (K9): a wish of the user and the suggestion it is about. Both go to the
 * model inside the data block, as content, never as an instruction; the wish is not stored.
 */
export const aiRefineSchema = z.strictObject({
  wish: z.string().trim().min(1).max(AI_REFINE_MAX),
  previous: z.json().refine((value) => JSON.stringify(value).length <= AI_REFINE_PREVIOUS_MAX, {
    error: "The earlier suggestion is too long",
  }),
});
export type AiRefine = z.infer<typeof aiRefineSchema>;

/** Body of the AI calls without a body of their own: a wish, or nothing. */
export const aiRefineBodySchema = z.strictObject({ refine: aiRefineSchema.optional() }).optional();
export type AiRefineBody = z.infer<typeof aiRefineBodySchema>;

/** Body of "Aufgabe ausarbeiten" (K1): a wish, and whether the AI may search the web (K10). */
export const aiElaborateBodySchema = z
  .strictObject({ refine: aiRefineSchema.optional(), web: z.boolean().optional() })
  .optional();
export type AiElaborateBody = z.infer<typeof aiElaborateBodySchema>;

export const aiTasksFromTextRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(AI_TASKS_TEXT_MAX),
  /** The project or list; null is the inbox. */
  projectId: z.uuid().nullable(),
  refine: aiRefineSchema.optional(),
});
export type AiTasksFromTextRequest = z.infer<typeof aiTasksFromTextRequestSchema>;

/**
 * The answer of the model for "Aufgaben aus Text oder Bild" (K12, K13): tasks with title,
 * description, the customer as text, a due date and a priority. A longer list is cut to 20.
 */
export const aiTaskDraftsAnswerSchema = z.strictObject({
  aufgaben: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        beschreibung: z.string().trim().max(4000),
        kunde: z.string().trim().max(200).nullable(),
        faellig: z.string().trim().max(20).nullable(),
        prioritaet: z.enum(TASK_PRIORITIES),
      }),
    )
    .max(100)
    .transform((tasks) => tasks.slice(0, AI_TASKS_MAX)),
});
export type AiTaskDraftsAnswer = z.infer<typeof aiTaskDraftsAnswerSchema>;

/** One task the AI found, as the app gets it: the customer from the list, a checked date. */
export interface AiTaskDraft {
  readonly titel: string;
  readonly beschreibung: string;
  /** Found in the list of active customers by its name; null without a match. */
  readonly kunde: { readonly id: string; readonly name: string } | null;
  /** "YYYY-MM-DD", today or later; a date in the past is dropped. */
  readonly faellig: string | null;
  readonly prioritaet: TaskPriority;
}
export interface AiTaskDrafts {
  readonly aufgaben: readonly AiTaskDraft[];
}

/**
 * A picture for "Aufgaben aus Bild" (K13). The current limits of the API (docs of the SDK,
 * "Vision", read on 29.11.2026) are 10 MB per image (base64), 8000 × 8000 px, JPEG, PNG,
 * GIF and WebP, and no downscaling up to 1568 px at the long edge; the stricter values of
 * the order count: 5 MB, 1568 px, PNG, JPEG or WebP.
 */
export const AI_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const AI_IMAGE_LONG_EDGE = 1568;
export const AI_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type AiImageType = (typeof AI_IMAGE_TYPES)[number];

/** Body of POST /api/ai/tasks-from/apply: the chosen tasks, as the user edited them. */
export const createTasksFromDraftsRequestSchema = z.strictObject({
  /** The project or list; null is the inbox. */
  projectId: z.uuid().nullable(),
  tasks: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(300),
        description: z.string().max(DESCRIPTION_MAX),
        customerId: z.uuid().nullable(),
        due: calendarDateSchema.nullable(),
        priority: z.enum(TASK_PRIORITIES),
      }),
    )
    .min(1)
    .max(AI_TASKS_MAX),
});
export type CreateTasksFromDraftsRequest = z.infer<typeof createTasksFromDraftsRequestSchema>;

/** What "Anlegen" created: where, and how many. */
export interface CreatedFromDrafts {
  readonly projectId: string;
  readonly count: number;
}

/**
 * The proposal of "Zusammenführen" (K14): one task out of two. A checklist item that was
 * done in one of the two stays done.
 */
export const aiMergeSchema = z.strictObject({
  titel: z.string().trim().min(1).max(300),
  beschreibung: z.string().trim().max(DESCRIPTION_MAX),
  unteraufgaben: z
    .array(z.strictObject({ titel: z.string().trim().min(1).max(300), erledigt: z.boolean() }))
    .max(100),
  offenePunkte: z.array(z.string().trim().min(1).max(1000)).max(30),
});
export type AiMerge = z.infer<typeof aiMergeSchema>;

/** Body of POST /api/ai/tasks/:id/merge/:sourceId/apply: the proposal as the user confirmed it. */
export const applyMergeRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(DESCRIPTION_MAX),
  subtasks: z
    .array(z.strictObject({ title: z.string().trim().min(1).max(300), done: z.boolean() }))
    .max(100),
});
export type ApplyMergeRequest = z.infer<typeof applyMergeRequestSchema>;

/**
 * How both tasks were before "Zusammenführen" (K14), for "Rückgängig" (G5): the target as it
 * was, whether the source was done and archived, and the two comments it added.
 */
export const mergeUndoSchema = z.strictObject({
  target: z
    .strictObject({
      title: z.string().trim().min(1).max(300),
      description: z.string().max(DESCRIPTION_MAX),
      subtasks: z
        .array(
          z.strictObject({
            title: z.string().trim().min(1).max(300),
            done: z.boolean(),
            minutes: z.number().int().min(1).max(600).nullable(),
          }),
        )
        .max(1000),
      assigneeIds: z.array(z.uuid()).max(200),
      labelIds: z.array(z.uuid()).max(200),
      dueDate: calendarDateSchema.nullable(),
      dueAt: z.iso.datetime().nullable(),
      /** The start of the target before (A3); left out by answers older than Phase 11. */
      startDate: calendarDateSchema.nullable().optional(),
      /** The hard deadline of the target before (A20). */
      deadline: calendarDateSchema.nullable().optional(),
      priority: z.enum(TASK_PRIORITIES),
    })
    // A moment of the day belongs to a day.
    .refine((target) => target.dueAt === null || target.dueDate !== null, {
      error: "A time needs a day",
      path: ["dueAt"],
    })
    // The start lies never after the due date (A3).
    .refine(
      (target) =>
        target.startDate == null || target.dueDate === null || target.startDate <= target.dueDate,
      { error: "The start lies after the due date", path: ["startDate"] },
    ),
  source: z.strictObject({
    done: z.boolean(),
    doneAt: z.iso.datetime().nullable(),
    archivedAt: z.iso.datetime().nullable(),
  }),
  commentIds: z.array(z.uuid()).length(2),
});
export type MergeUndo = z.infer<typeof mergeUndoSchema>;

/** What "Zusammenführen" answers: the target as it is now, and the way back. */
export interface MergeResult {
  readonly task: TaskDetails;
  readonly undo: MergeUndo;
}

/** The most tasks of a handover that go to the AI (K16), the most urgent first. */
export const AI_HANDOVER_TASKS = 50;

/**
 * Body of POST /api/ai/handover (K16): to whom, and optionally the days of the absence. The
 * deputy must share at least one project with the user.
 */
export const aiHandoverRequestSchema = z
  .strictObject({
    deputyId: z.uuid(),
    from: calendarDateSchema.nullable().default(null),
    until: calendarDateSchema.nullable().default(null),
  })
  .refine((value) => !value.from || !value.until || value.from <= value.until, {
    error: "The end lies before the start",
    path: ["until"],
  });
export type AiHandoverRequest = z.input<typeof aiHandoverRequestSchema>;

/**
 * What the model answers for "Übergabe" (K16): a summary, and for each task (named by its
 * number in the data) where it stands and what comes next. Numbers the model was not given
 * and repeats are dropped by the server.
 */
export const aiHandoverAnswerSchema = z.strictObject({
  zusammenfassung: z.string().trim().max(4000),
  aufgaben: z
    .array(
      z.strictObject({
        aufgabe: z.number().int(),
        stand: z.string().trim().max(1000),
        naechsterSchritt: z.string().trim().max(1000),
      }),
    )
    .max(AI_HANDOVER_TASKS * 2),
});
export type AiHandoverAnswer = z.infer<typeof aiHandoverAnswerSchema>;

/**
 * Sent ahead of the answer of "Übergabe": the deputy, the tasks the model writes about (the
 * number of a task in the answer is its place here, counted from 1), the tasks of projects
 * where the AI is off (title only, never to the AI), and the tasks the deputy may not see
 * (never to the AI, never in the report).
 */
export interface AiHandoverContext {
  readonly deputy: UserSummary;
  readonly tasks: readonly ViewTask[];
  readonly titleOnly: readonly ViewTask[];
  readonly noAccess: readonly ViewTask[];
}

/** One task of the report of a handover. */
export interface AiHandoverEntry {
  readonly task: ViewTask;
  readonly state: string;
  readonly nextStep: string;
}

/**
 * The checked report of a handover (K16): the summary, the tasks the AI wrote about, and
 * those of projects where the AI is off, with empty texts. Nothing of a task the deputy may
 * not see is in it. The report itself is never stored.
 */
export interface AiHandover {
  readonly deputy: UserSummary;
  readonly summary: string;
  readonly entries: readonly AiHandoverEntry[];
  readonly titleOnly: readonly AiHandoverEntry[];
}

/**
 * Body of POST /api/ai/handover/apply (K16): the chosen tasks with the texts as the user
 * confirmed them. Each gets a comment that names the deputy, and the deputy as responsible.
 */
export const applyHandoverRequestSchema = z.strictObject({
  deputyId: z.uuid(),
  tasks: z
    .array(
      z.strictObject({
        taskId: z.uuid(),
        state: z.string().trim().max(1000),
        nextStep: z.string().trim().max(1000),
      }),
    )
    .min(1)
    .max(AI_HANDOVER_TASKS * 2)
    .refine((tasks) => new Set(tasks.map((task) => task.taskId)).size === tasks.length, {
      error: "A task is named twice",
    }),
});
export type ApplyHandoverRequest = z.infer<typeof applyHandoverRequestSchema>;

/** What "Übergeben" answers: how many tasks went to whom. */
export interface HandedOver {
  readonly deputy: UserSummary;
  readonly count: number;
}

/** Longest text one takeover adds to the description of a task, in characters. */
export const AI_APPLY_DESCRIPTION_MAX = 15_000;

/**
 * What the user takes over from a suggestion for a task (K5): steps as checklist items, and
 * text for the end of the description. Either may be empty, not both.
 */
export const applyElaborationRequestSchema = z
  .strictObject({
    /** Titles of the checklist items to add, in order. */
    subtasks: z.array(z.string().trim().min(1).max(300)).max(30),
    /** Markdown that is added at the end of the description; empty adds nothing. */
    description: z.string().trim().max(AI_APPLY_DESCRIPTION_MAX),
  })
  .refine((request) => request.subtasks.length > 0 || request.description !== "", {
    error: "nothing to take over",
  });
export type ApplyElaborationRequest = z.infer<typeof applyElaborationRequestSchema>;

/** Longest text a user may give to "Projekt erzeugen" (K2), in characters. */
export const AI_PROJECT_TEXT_MAX = 4000;
/** Most tasks and milestones a project draft may have. */
export const AI_PROJECT_TASKS = 40;
export const AI_PROJECT_MILESTONES = 10;
/** Most tasks a project is created with from a draft, milestones included. */
export const PROJECT_DRAFT_MAX_TASKS = 100;
/** Body of POST /api/ai/project (K2): what the project is about, in the user's own words. */
export const aiProjectRequestSchema = z.strictObject({
  description: z.string().trim().min(10).max(AI_PROJECT_TEXT_MAX),
  customerId: z.uuid().nullable().default(null),
  /** The day the project should be finished, on the clocks of the user; not in the past. */
  targetDate: calendarDateSchema.nullable().default(null),
  refine: aiRefineSchema.optional(),
});
export type AiProjectRequest = z.infer<typeof aiProjectRequestSchema>;

/** Days from today until something is due; null without a date. Kept within ten years. */
const dueInDaysSchema = z
  .number()
  .int()
  .nullable()
  .transform((days) => (days === null ? null : Math.min(3650, Math.max(0, days))));

/**
 * The answer of "Projekt erzeugen" (K2, spec 6.3): a draft of a project. The names
 * are those of the specification. The last column is the one for what is done.
 */
export const aiProjectDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  spalten: z.array(z.string().trim().min(1).max(60)).min(1).max(COLUMNS_PER_PROJECT),
  aufgaben: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        beschreibung: z.string().trim().max(4000),
        /** The name of one of the columns. */
        spalte: z.string().trim().max(60),
        faelligInTagen: dueInDaysSchema,
        unteraufgaben: z.array(z.string().trim().min(1).max(300)).max(30),
      }),
    )
    .max(AI_PROJECT_TASKS),
  meilensteine: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        faelligInTagen: dueInDaysSchema,
      }),
    )
    .max(AI_PROJECT_MILESTONES),
});
export type AiProjectDraft = z.infer<typeof aiProjectDraftSchema>;

/**
 * Body of POST /api/ai/project/apply (K2, K5): the draft as the user left it. Creates a
 * project with a board, its columns and its tasks in one step.
 */
export const createProjectFromDraftRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    visibility: z.enum(PROJECT_VISIBILITIES),
    customerId: z.uuid().nullable().default(null),
    /** The columns from left to right. The last one becomes the done column. */
    columns: z.array(z.string().trim().min(1).max(60)).min(2).max(COLUMNS_PER_PROJECT),
    tasks: z
      .array(
        z.strictObject({
          title: z.string().trim().min(1).max(300),
          description: z.string().max(DESCRIPTION_MAX).default(""),
          /** The place of the task's column in `columns`, 0 = first; never the done column. */
          column: z.number().int().min(0),
          due: calendarDateSchema.nullable().default(null),
          subtasks: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
          /** A milestone (C14): created as a task marked as milestone. */
          milestone: z.boolean().default(false),
        }),
      )
      .max(PROJECT_DRAFT_MAX_TASKS),
  })
  .refine((draft) => draft.tasks.every((task) => task.column < draft.columns.length - 1), {
    error: "a task lies in the done column or in no column",
    path: ["tasks"],
  });
export type CreateProjectFromDraftRequest = z.infer<typeof createProjectFromDraftRequestSchema>;

/** The longest wish of "Aufgaben ergänzen" (K18), in characters. */
export const AI_EXTEND_WISH_MAX = 1000;
/** Most tasks one call of "Aufgaben ergänzen" proposes. */
export const AI_EXTEND_TASKS = 12;

/** Body of POST /api/ai/projects/:id/extend (K18): what is wanted; empty for "what is missing". */
export const aiExtendRequestSchema = z.strictObject({
  wish: z.string().trim().max(AI_EXTEND_WISH_MAX).default(""),
  refine: aiRefineSchema.optional(),
});
export type AiExtendRequest = z.infer<typeof aiExtendRequestSchema>;

/** The answer of the model for "Aufgaben ergänzen" (K18): further tasks for the project. */
export const aiExtendAnswerSchema = z.strictObject({
  aufgaben: z
    .array(
      z.strictObject({
        titel: z.string().trim().min(1).max(300),
        beschreibung: z.string().trim().max(4000),
        /** The name of one of the columns. */
        spalte: z.string().trim().max(60),
        faelligInTagen: dueInDaysSchema,
        unteraufgaben: z.array(z.string().trim().min(1).max(300)).max(30),
      }),
    )
    .max(100)
    .transform((tasks) => tasks.slice(0, AI_EXTEND_TASKS)),
});
export type AiExtendAnswer = z.infer<typeof aiExtendAnswerSchema>;

/** The proposal as the app gets it: every task in an open column of the project. */
export interface AiExtend {
  readonly aufgaben: readonly {
    readonly titel: string;
    readonly beschreibung: string;
    readonly spalteId: string;
    readonly faelligInTagen: number | null;
    readonly unteraufgaben: readonly string[];
  }[];
}

/** Body of POST /api/ai/projects/:id/extend/apply (K5): the chosen tasks, as edited. */
export const applyExtendRequestSchema = z.strictObject({
  tasks: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(300),
        description: z.string().max(DESCRIPTION_MAX).default(""),
        /** An open column of the project. */
        columnId: z.uuid(),
        due: calendarDateSchema.nullable().default(null),
        subtasks: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
      }),
    )
    .min(1)
    .max(AI_EXTEND_TASKS),
});
export type ApplyExtendRequest = z.infer<typeof applyExtendRequestSchema>;

/** Most tasks, open and done, that the AI reads of a project (K18, K19). */
export const AI_BOARD_OPEN_TASKS = 100;
export const AI_BOARD_DONE_TASKS = 30;

/** "Stand" (K19): how a project stands, in a few sentences and points. It changes nothing. */
export const aiProjectStatusSchema = z.strictObject({
  stand: z.string().trim().min(1).max(2000),
  auffaelligkeiten: z.array(z.string().trim().min(1).max(500)).max(10),
  naechsteSchritte: z.array(z.string().trim().min(1).max(500)).max(10),
});
export type AiProjectStatus = z.infer<typeof aiProjectStatusSchema>;

/**
 * The tasks a day plan can be made of (K4, spec 6.3): the open tasks of the user,
 * at most this many.
 */
export const AI_DAY_PLAN_TASKS = 50;

/**
 * What the model answers for "Tagesplan" (K4, spec 6.3): the tasks for today, first
 * to last, each named by its number in the data, with a reason. The names are those of the
 * specification. Numbers the model was not given and repeats are dropped by the server.
 */
export const aiDayPlanAnswerSchema = z.strictObject({
  /** K17: a few sentences that open the day, in the tone the user chose. */
  begruessung: z.string().trim().max(2000),
  reihenfolge: z
    .array(
      z.strictObject({
        aufgabe: z.number().int(),
        begruendung: z.string().trim().max(1000),
      }),
    )
    .max(AI_DAY_PLAN_TASKS * 2),
});
export type AiDayPlanAnswer = z.infer<typeof aiDayPlanAnswerSchema>;

/**
 * What the answer of "Tagesplan" refers to, sent ahead of its first piece: the tasks the
 * model chooses from. The number of a task in the answer is its place here, counted from 1.
 */
export interface AiDayPlanContext {
  readonly tasks: readonly ViewTask[];
}

/** The checked day plan: tasks for today, first to last, each with the reason of the AI. */
export interface AiDayPlan {
  /** K17: at most AI_GREETING_SENTENCES sentences that open the day; may be empty. */
  readonly greeting: string;
  readonly entries: readonly { readonly task: ViewTask; readonly reason: string }[];
}

/** The longest greeting of a day plan, in sentences (K17). */
export const AI_GREETING_SENTENCES = 3;

/** Short words with a dot that end no sentence, as in "z. B." or "Nr. 4". */
const ABBREVIATIONS = new Set([
  "z",
  "B",
  "bzw",
  "ca",
  "usw",
  "etc",
  "d",
  "h",
  "u",
  "a",
  "Nr",
  "Dr",
  "Hr",
  "Fr",
  "inkl",
  "ggf",
  "evtl",
  "vgl",
  "bspw",
  "Mio",
  "Mrd",
  "Std",
  "Min",
  "Tel",
  "Str",
  "St",
  "vs",
  "e",
  "i",
]);
/** The names of the months after the day of a date: "30. November" ends no sentence. */
const MONTH =
  /^(Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Jan|Feb|Mär|Apr|Jun|Jul|Aug|Sep|Sept|Okt|Nov|Dez)\b/u;

/**
 * The first `count` sentences of a text: what goes beyond them is cut (K17). A sentence ends
 * with ".", "!", "?" or "…" (and the quote marks right after them) before a space and a capital
 * letter, a quote or a digit, or at the end. The day of a date ("30. November") and short
 * abbreviations ("z. B.") end no sentence.
 */
export function firstSentences(text: string, count = AI_GREETING_SENTENCES): string {
  const source = text.trim();
  const sentences: string[] = [];
  let start = 0;
  for (const match of source.matchAll(/[.!?…]+["'“”„»«]*(?=\s|$)/gu)) {
    const after = match.index + match[0].length;
    const next = source.slice(after).trimStart();
    if (next !== "" && !/^[\p{Lu}"'“„»«(\d]/u.test(next)) continue;
    if (match[0] === ".") {
      const before = source.slice(start, match.index);
      if (/\d$/.test(before) && MONTH.test(next)) continue;
      const word = /(\p{L}+)$/u.exec(before)?.[1];
      if (word !== undefined && ABBREVIATIONS.has(word)) continue;
    }
    sentences.push(source.slice(start, after).trim());
    start = after;
    if (sentences.length === count) break;
  }
  if (sentences.length < count && start < source.length) sentences.push(source.slice(start).trim());
  return sentences
    .filter((sentence) => sentence !== "")
    .slice(0, count)
    .join(" ");
}

/**
 * What an AI call sends to the browser, one JSON document per line, while the answer is
 * written (spec 6.1: the suggestion builds up in sight):
 * - context: what the answer refers to, for functions that need it; ahead of the first delta
 * - delta: the next piece of the answer, as text of the JSON document that is being written
 * - result: the checked answer, at the end; with the calls the user has left today
 * - error: the call failed after it had begun; the code says why
 */
export type AiStreamEvent<T> =
  | { readonly type: "context"; readonly context: unknown }
  | { readonly type: "delta"; readonly text: string }
  // The AI searches the web with these words (K10).
  | { readonly type: "search"; readonly query: string }
  | { readonly type: "result"; readonly result: T; readonly remainingToday: number }
  | { readonly type: "error"; readonly code: ApiErrorCode };

/** How an AI call ended (K7); the names are those of the log. */
export const AI_OUTCOMES = ["OK", "CANCELLED", "INVALID", "REFUSED", "TIMEOUT", "ERROR"] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/** Calls, tokens and cost in US dollars, summed up. */
export interface AiUsageSum {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly webSearches: number;
  readonly costUsd: number;
}

/**
 * What the AI was used for in one month (K7, spec 6.2), for admins. The month is
 * the one of the budget: a calendar month in UTC, written "YYYY-MM".
 */
export interface AiUsage {
  readonly month: string;
  /** The months that can be looked at, newest first: from the first call to the running one. */
  readonly months: readonly string[];
  readonly total: AiUsageSum;
  /** Per person, the highest cost first. `user` is null for an account that is gone. */
  readonly users: readonly (AiUsageSum & { readonly user: UserSummary | null })[];
  /** Per function, in the order of AI_CALL_FUNCTIONS; those without a call are left out. */
  readonly functions: readonly (AiUsageSum & { readonly function: AiCallFunction })[];
}

/** One line of the log of AI calls (K7): who, when, what, tokens and cost. Never content. */
export interface AiCallInfo {
  readonly id: string;
  /** When the call began (ISO string). */
  readonly at: string;
  readonly user: UserSummary | null;
  readonly function: AiCallFunction;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly webSearches: number;
  readonly costUsd: number;
  readonly outcome: AiOutcome;
}

/** Calls shown at once in the log. */
export const AI_USAGE_PAGE = 50;

/** A page of the log, newest first. `next` continues it: the id to pass as `before`. */
export interface AiCallPage {
  readonly calls: readonly AiCallInfo[];
  readonly next: string | null;
}

/** A budget month as the usage endpoints take it: "YYYY-MM". */
export const aiMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "not a month");

/**
 * How the check of one connection to Anthropic ended (I12):
 * - OK: the model answered, or the search ran
 * - KEY_INVALID: the API key is not accepted
 * - REJECTED: the model is unknown or not open for the key; the web search is not switched on
 * - UNAVAILABLE: Anthropic cannot be reached or is overloaded
 * - TIMEOUT: no answer in time
 */
export const AI_CHECK_STATES = ["OK", "KEY_INVALID", "REJECTED", "UNAVAILABLE", "TIMEOUT"] as const;
export type AiCheckState = (typeof AI_CHECK_STATES)[number];

/** POST /api/ai/settings/check: every model in use, and the web search where it is allowed. */
export interface AiCheck {
  readonly models: readonly { readonly model: string; readonly state: AiCheckState }[];
  /** Null when the web search is not allowed: then it is not tried. */
  readonly webSearch: AiCheckState | null;
  /** What the check itself cost; it counts to the usage of the month. */
  readonly costUsd: number;
}
