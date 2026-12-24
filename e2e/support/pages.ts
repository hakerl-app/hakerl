// The pages of the app, for the style inventory (V53, tests/style-inventory.spec.ts) and the
// check of accessibility (J4, tests/accessibility.spec.ts): one list, so that a new page is
// measured by both. Every page here has its title in "header h1". Signed in as an admin, who
// sees the admin areas, too.

/** Every page, with `project` as the project of the board, its views and its settings. */
export function appPages(project: string): string[] {
  return [
    "/my-day",
    "/inbox",
    "/planned",
    "/important",
    "/assigned",
    // The Eisenhower matrix (B10), and the page a share lands on (H3), here without a share.
    "/matrix",
    "/share",
    // The page of a form (E5), here with an address nobody has: its empty state.
    "/forms/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef",
    "/projects",
    "/projects/archived",
    "/folders",
    "/filters",
    "/projects/new",
    "/lists/new",
    "/search?q=Router",
    // "Auswertung" (A19, C17, C18).
    "/reports/time",
    "/reports/time?von=2020-01-01&bis=2020-01-31&zeitraum=own",
    "/reports/customers",
    "/reports/workload",
    "/reports/week",
    `/projects/${project}`,
    `/projects/${project}?ansicht=liste`,
    `/projects/${project}?ansicht=tabelle`,
    `/projects/${project}?gruppe=person`,
    `/projects/${project}?ansicht=kalender`,
    `/projects/${project}?ansicht=kalender&woche=2030-01-14`,
    `/projects/${project}?ansicht=kalender&zeitleiste=2030-01`,
    // The print view (B9): a sheet of its own, its head is header h1 as well.
    "/print/views/planned",
    "/print/views/matrix",
    `/print/projects/${project}`,
    `/projects/${project}/settings`,
    `/projects/${project}/overview`,
    `/projects/${project}/notes`,
    `/projects/${project}/archive`,
    `/projects/${project}/trash`,
    "/settings/appearance",
    "/settings/work",
    "/settings/templates",
    "/settings/profile",
    "/settings/notifications",
    "/settings/security",
    "/settings/export",
    "/settings/interfaces",
    "/settings/users",
    "/settings/sign-in",
    "/settings/teams",
    "/settings/customers",
    "/settings/labels",
    "/settings/ai",
    "/settings/ai?tab=budget",
    "/settings/ai?tab=models",
    "/settings/ai?tab=usage",
    "/settings/projects",
    "/settings/system",
    "/settings/audit",
  ];
}
