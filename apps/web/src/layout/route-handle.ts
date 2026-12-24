/**
 * Static data of a route: the key of its title.
 * Example: { title: "pages.myDay.title" }.
 */
export interface RouteHandle {
  title:
    | "pages.myDay.title"
    | "pages.inbox.title"
    | "pages.planned.title"
    | "pages.matrix.title"
    | "pages.time.title"
    | "pages.customers.title"
    | "pages.workload.title"
    | "pages.week.title"
    | "pages.share.title"
    | "pages.form.title"
    | "pages.important.title"
    | "pages.assigned.title"
    | "pages.notFound.title"
    | "pages.savedFilters.title"
    | "settings.templates.title"
    | "settings.appearance.title"
    | "settings.profile.title"
    | "settings.work.title"
    | "settings.security.title"
    | "settings.export.title"
    | "settings.notifications.title"
    | "settings.users.title"
    | "settings.signIn.title"
    | "settings.teams.title"
    | "settings.system.title"
    | "settings.customers.title"
    | "settings.labels.title"
    | "settings.ai.title"
    | "settings.ownerless.title"
    | "settings.audit.title"
    | "settings.webhooks.title"
    | "projects.new"
    | "projects.newList"
    | "projects.title"
    | "projects.overview.title"
    | "projects.archived.title"
    | "projects.settings.title"
    | "folders.title"
    | "search.title"
    | "tasks.title"
    | "notes.heading"
    | "tasks.archive.title"
    | "projects.overviewPage.title"
    | "tasks.bin.title";
}

function isRouteHandle(value: unknown): value is RouteHandle {
  return typeof value === "object" && value !== null && "title" in value;
}

/** Handle of the deepest matched route that has one. */
export function routeHandleOf(
  matches: readonly { route: { handle?: unknown } }[] | null,
): RouteHandle | undefined {
  for (const match of (matches ?? []).toReversed()) {
    if (isRouteHandle(match.route.handle)) return match.route.handle;
  }
  return undefined;
}
