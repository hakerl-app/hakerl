import { z } from "zod";

import type { Language } from "./language.js";
import type { CustomerInfo, UserSummary } from "./directory.js";

export const PROJECT_VISIBILITIES = ["PRIVATE", "TEAM"] as const;
export type ProjectVisibility = (typeof PROJECT_VISIBILITIES)[number];

/**
 * The colours a project can have (C15): those of the labels without red. Red is the tone of
 * `--danger`; a red project would stand next to "überfällig" and "Höchstzahl überschritten" on
 * every card. Names as in design/tokens.json; CHECK projects_color_known holds the same list.
 */
export const PROJECT_COLORS = ["blau", "gruen", "bernstein", "violett"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];
export const projectColorSchema = z.enum(PROJECT_COLORS);
export const isProjectColor = (value: unknown): value is ProjectColor =>
  PROJECT_COLORS.some((color) => color === value);

/** Roles that can be granted through a share or as the default of a team-visible project. */
export const SHARE_ROLES = ["READ", "EDIT"] as const;
export type ShareRole = (typeof SHARE_ROLES)[number];

/** Project roles (spec 4.1): Besitzer, Bearbeiten, Nur lesen. */
export type ProjectRole = "OWNER" | ShareRole;

const RANK: Record<ProjectRole, number> = { READ: 1, EDIT: 2, OWNER: 3 };

/** True when `role` is at least `minimum`. No role at all is never enough. */
export function hasProjectRole(role: ProjectRole | null, minimum: ProjectRole): boolean {
  return role !== null && RANK[role] >= RANK[minimum];
}

/** The strongest of the given roles, or null for an empty list. */
export function strongestRole(roles: readonly ProjectRole[]): ProjectRole | null {
  return roles.reduce<ProjectRole | null>(
    (best, role) => (best === null || RANK[role] > RANK[best] ? role : best),
    null,
  );
}

/**
 * The role of one user in one project (spec 4.1):
 * - the owner is always the owner;
 * - visibility TEAM gives everybody the project's default role;
 * - shares with the user or with one of the user's teams count as well;
 * - the strongest of these wins; without any of them there is no access.
 * System admins get no extra access here.
 */
export function effectiveProjectRole(
  project: { ownerId: string; visibility: ProjectVisibility; defaultRole: ShareRole },
  userId: string,
  shareRoles: readonly ShareRole[],
): ProjectRole | null {
  if (project.ownerId === userId) return "OWNER";
  return strongestRole(
    project.visibility === "TEAM" ? [...shareRoles, project.defaultRole] : shareRoles,
  );
}

/** A share of a project with a person or a team. */
export interface ProjectShare {
  readonly type: "user" | "team";
  /** Id of the user or team. */
  readonly id: string;
  readonly name: string;
  readonly role: ShareRole;
}

/** A project as the requesting user sees it. */
/**
 * PROJECT: a project with a board. LIST: a simple list (B5, B6). INBOX: the personal list every
 * user has for tasks without a project (B3); it cannot be shared, renamed or handed over.
 */
export const PROJECT_KINDS = ["PROJECT", "LIST", "INBOX"] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

/** Name of every user's inbox. */
export const INBOX_NAME = "Meine Aufgaben";
/** The same per language of its owner (J8); it changes with the language of the account. */
export const INBOX_NAMES: Readonly<Record<Language, string>> = { de: INBOX_NAME, en: "My tasks" };

export interface ProjectInfo {
  readonly id: string;
  readonly name: string;
  readonly kind: ProjectKind;
  readonly visibility: ProjectVisibility;
  readonly defaultRole: ShareRole;
  readonly owner: UserSummary;
  readonly customer: CustomerInfo | null;
  /**
   * The requesting user's own role in this project. In an archived project everybody reads
   * only, the owner too.
   */
  readonly role: ProjectRole;
  /**
   * Since when the project is archived (C5), or null. An archived project is off the sidebar
   * and the views; its owner restores it.
   */
  readonly archivedAt: string | null;
  /**
   * The project this one lies under (C9), only when the user may see that one too; otherwise
   * null, and the project stands at the top. Left out where it cannot be told (a new project).
   */
  readonly parentId?: string | null;
  /** The colour of the project (C15), or null. Left out where it cannot be told. */
  readonly color?: ProjectColor | null;
}

export interface ProjectDetails extends ProjectInfo {
  readonly shares: readonly ProjectShare[];
}

/** What an admin sees of a project whose owner is blocked: just enough to hand it over. */
export interface OwnerlessProject {
  readonly id: string;
  readonly name: string;
  readonly owner: UserSummary;
}

export const projectNameSchema = z.string().trim().min(1).max(120);

/** Body of POST /api/projects. Visibility is chosen when the project is created (D11). */
export const createProjectRequestSchema = z.strictObject({
  name: projectNameSchema,
  visibility: z.enum(PROJECT_VISIBILITIES),
  defaultRole: z.enum(SHARE_ROLES).default("EDIT"),
  customerId: z.uuid().nullable().default(null),
  /** A project with a board, or a simple list. An inbox is never created by hand. */
  kind: z.enum(["PROJECT", "LIST"]).default("PROJECT"),
  /** The colour of the project (C15); none unless chosen. */
  color: projectColorSchema.nullable().default(null),
});
export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;

/** Body of PATCH /api/projects/:id. */
export const updateProjectRequestSchema = z.strictObject({
  name: projectNameSchema.optional(),
  visibility: z.enum(PROJECT_VISIBILITIES).optional(),
  defaultRole: z.enum(SHARE_ROLES).optional(),
  customerId: z.uuid().nullable().optional(),
  /** The project to lie under (C9), or null for the top. Only the owner sets it. */
  parentId: z.uuid().nullable().optional(),
  /** The colour (C15), or null for none. Needs "Bearbeiten", like the name. */
  color: projectColorSchema.nullable().optional(),
});
export type UpdateProjectRequest = z.infer<typeof updateProjectRequestSchema>;

/**
 * How deep projects lie under each other (C9, spec 4.4): three levels, e.g. customer,
 * project and part project.
 */
export const PROJECT_LEVELS_MAX = 3;

/** How many tasks a project may have to be copied in one go (C5). */
export const PROJECT_COPY_MAX_TASKS = 2000;

/**
 * Body of POST /api/projects/:id/copy (C5). The copy belongs to who makes it and starts with
 * the columns and the open and done tasks of the original, all of them open again. Comments,
 * files, reminders and stars stay behind.
 */
export const copyProjectRequestSchema = z.strictObject({
  name: projectNameSchema,
  /** Takes the due dates and repetitions of the tasks along. */
  dueDates: z.boolean().default(false),
  /** Takes visibility, shares and the responsible people along; without it the copy is private. */
  people: z.boolean().default(false),
});
export type CopyProjectRequest = z.infer<typeof copyProjectRequestSchema>;

/** Body of PUT /api/projects/:id/shares: replaces all shares of the project. */
export const setProjectSharesRequestSchema = z.strictObject({
  users: z
    .array(z.strictObject({ userId: z.uuid(), role: z.enum(SHARE_ROLES) }))
    .max(500)
    .default([]),
  teams: z
    .array(z.strictObject({ teamId: z.uuid(), role: z.enum(SHARE_ROLES) }))
    .max(500)
    .default([]),
});
export type SetProjectSharesRequest = z.infer<typeof setProjectSharesRequestSchema>;

/** Body of the two routes that hand a project to a new owner. */
export const transferOwnershipRequestSchema = z.strictObject({ userId: z.uuid() });
export type TransferOwnershipRequest = z.infer<typeof transferOwnershipRequestSchema>;
