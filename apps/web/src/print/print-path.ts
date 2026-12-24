/**
 * The print view of a page (B9, plan step 13): the fixed views, "Mein Tag",
 * the inbox, the matrix, a saved filter and a project with the choices of its address. Null
 * where a page has none; there Ctrl+P prints the page itself.
 */
export function printPathOf(pathname: string, search = ""): string | null {
  const params = new URLSearchParams(search);
  if (pathname === "/my-day") return "/print/views/my-day";
  if (pathname === "/inbox") return "/print/views/inbox";
  if (pathname === "/planned") {
    const shown = params.get("zeige");
    return `/print/views/planned${shown ? `?zeige=${encodeURIComponent(shown)}` : ""}`;
  }
  if (pathname === "/important" || pathname === "/assigned" || pathname === "/matrix") {
    return `/print/views${pathname}`;
  }
  const filter = /^\/filters\/([0-9a-f-]{36})$/.exec(pathname);
  if (filter) return `/print/filters/${filter[1] ?? ""}`;
  const project = /^\/projects\/([0-9a-f-]{36})$/.exec(pathname);
  if (project) return `/print/projects/${project[1] ?? ""}${search}`;
  return null;
}

/** The page a print view belongs to: where „Zurück“ leads. */
export function sourceOf(printPath: string, search = ""): string {
  const view = /^views\/([a-z-]+)$/.exec(printPath);
  if (view) return `/${view[1] ?? "my-day"}${view[1] === "planned" ? search : ""}`;
  const filter = /^filters\/([^/]+)$/.exec(printPath);
  if (filter) return `/filters/${filter[1] ?? ""}`;
  const project = /^projects\/([^/]+)$/.exec(printPath);
  if (project) return `/projects/${project[1] ?? ""}${search}`;
  return "/";
}
