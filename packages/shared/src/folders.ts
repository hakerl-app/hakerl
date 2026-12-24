import { z } from "zod";

// Folders (B5): each user groups projects and lists in the sidebar in their own folders.
// - A folder belongs to one user; nobody else sees it.
// - A project or list lies in at most one folder per user, or in none.
// - The inbox is never in a folder.

export interface FolderInfo {
  readonly id: string;
  readonly name: string;
  /** Shown closed in the sidebar. */
  readonly collapsed: boolean;
  /** The projects and lists in the folder that the user can see, by name. */
  readonly projectIds: readonly string[];
}

/** Most folders one user can have. */
export const FOLDERS_PER_USER = 50;

const folderNameSchema = z.string().trim().min(1).max(60);

export const createFolderRequestSchema = z.strictObject({ name: folderNameSchema });
export type CreateFolderRequest = z.infer<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z.strictObject({
  name: folderNameSchema.optional(),
  collapsed: z.boolean().optional(),
  /** New place among the user's folders, 0 = first. A place past the end means the end. */
  position: z.number().int().min(0).max(FOLDERS_PER_USER).optional(),
});
export type UpdateFolderRequest = z.infer<typeof updateFolderRequestSchema>;

/** Body of PUT /api/projects/:id/folder: the folder to keep the project in, or null for none. */
export const setProjectFolderRequestSchema = z.strictObject({ folderId: z.uuid().nullable() });
export type SetProjectFolderRequest = z.infer<typeof setProjectFolderRequestSchema>;
