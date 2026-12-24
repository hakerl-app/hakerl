/** Where "Neues Projekt hier" and "Neue Liste hier" lead: the page with this folder chosen. */
export function newInFolder(kind: "project" | "list", folderId: string): string {
  return `/${kind === "list" ? "lists" : "projects"}/new?ordner=${folderId}`;
}
