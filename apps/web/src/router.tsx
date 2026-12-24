import { createBrowserRouter, Navigate, type RouteObject } from "react-router";

import { ChangePasswordPage } from "@/auth/change-password-page";
import { LoginPage } from "@/auth/login-page";
import { RequireAuth } from "@/auth/require-auth";
import { TwoFactorSetupPage } from "@/auth/two-factor-setup-page";
import { FoldersPage } from "@/folders/folders-page";
import { FormPage } from "@/forms/form-page";
import { AppShell } from "@/layout/app-shell";
import { HOME_PATH, REPORTS, VIEWS } from "@/layout/navigation";
import type { RouteHandle } from "@/layout/route-handle";
import { MyDayPage } from "@/my-day/my-day-page";
import { ProjectNewPage } from "@/projects/project-new-page";
import { ProjectPage } from "@/projects/project-page";
import { NotFoundPage } from "@/routes/not-found";
import { TemplatesPage } from "@/routes/settings/templates";
import { AiSettingsPage } from "@/routes/settings/ai";
import { AppearancePage } from "@/routes/settings/appearance";
import { AuditPage } from "@/routes/settings/audit";
import { CustomersPage } from "@/routes/settings/customers";
import { ExportPage } from "@/routes/settings/export";
import { InterfacesPage } from "@/routes/settings/interfaces";
import { LabelsPage } from "@/routes/settings/labels";
import { NotificationSettingsPage } from "@/routes/settings/notifications";
import { OwnerlessProjectsPage } from "@/routes/settings/ownerless-projects";
import { ProfilePage } from "@/routes/settings/profile";
import { SecurityPage } from "@/routes/settings/security";
import { AdminOnly, SettingsIndex, SettingsLayout } from "@/routes/settings/settings-layout";
import { SignInSettingsPage } from "@/routes/settings/sign-in";
import { SystemSettingsPage } from "@/routes/settings/system";
import { TeamsPage } from "@/routes/settings/teams";
import { UsersPage } from "@/routes/settings/users";
import { WorkPage } from "@/routes/settings/work";
import { ArchivedProjectsPage } from "@/projects/archived-projects-page";
import { ProjectOverviewPage } from "@/projects/project-overview-page";
import { ProjectSettingsPage } from "@/projects/project-settings-page";
import { ProjectsOverviewPage } from "@/projects/projects-overview-page";
import { SearchPage } from "@/search/search-page";
import { SavedFilterPage } from "@/filters/saved-filter-page";
import { SavedFiltersPage } from "@/filters/saved-filters-page";
import { TaskViewPage } from "@/views/task-view-page";
import { ArchivePage } from "@/tasks/archive-page";
import { InboxPage } from "@/tasks/inbox-page";
import { TaskPage } from "@/tasks/task-page";
import { TrashPage } from "@/tasks/trash-page";
import { MatrixPage } from "@/matrix/matrix-page";
import { CustomerPage } from "@/reports/customer-page";
import { CustomersOverviewPage } from "@/reports/customers-page";
import { WeekReportPage } from "@/reports/week-report-page";
import { WorkloadPage } from "@/reports/workload-page";
import { TimeReportPage } from "@/reports/time-report-page";
import { NotePage } from "@/notes/note-page";
import { NotesPage } from "@/notes/notes-page";
import { PrintPage } from "@/print/print-page";
import { SharePage } from "@/share/share-page";

const handle = (value: RouteHandle): RouteHandle => value;

/**
 * The pages inside the base layout. They are no children of a route of the router: the layout
 * draws them itself, for the page that is shown, which behind an open task is not the address
 * (see AppShell).
 */
const pages: RouteObject[] = [
  { index: true, element: <Navigate to={HOME_PATH} replace /> },
  ...VIEWS.map((view): RouteObject => ({
    path: view.path,
    element:
      view.id === "inbox" ? (
        <InboxPage />
      ) : view.id === "myDay" ? (
        <MyDayPage />
      ) : view.id === "matrix" ? (
        <MatrixPage />
      ) : (
        <TaskViewPage view={view.id} />
      ),
    handle: handle({ title: `pages.${view.id}.title` }),
  })),
  { path: "reports", element: <Navigate to={REPORTS[0].path} replace /> },
  {
    path: "reports/time",
    element: <TimeReportPage />,
    handle: handle({ title: "pages.time.title" }),
  },
  {
    path: "reports/customers",
    element: <CustomersOverviewPage />,
    handle: handle({ title: "pages.customers.title" }),
  },
  {
    path: "reports/customers/:customerId",
    element: <CustomerPage />,
    handle: handle({ title: "pages.customers.title" }),
  },
  {
    path: "reports/workload",
    element: <WorkloadPage />,
    handle: handle({ title: "pages.workload.title" }),
  },
  {
    path: "reports/week",
    element: <WeekReportPage />,
    handle: handle({ title: "pages.week.title" }),
  },
  {
    path: "projects",
    element: <ProjectsOverviewPage />,
    handle: handle({ title: "projects.overview.title" }),
  },
  {
    path: "projects/new",
    element: <ProjectNewPage />,
    handle: handle({ title: "projects.new" }),
  },
  {
    path: "search",
    element: <SearchPage />,
    handle: handle({ title: "search.title" }),
  },
  {
    path: "lists/new",
    // Its own element: coming from "Neues Projekt", the form starts over as a list.
    element: <ProjectNewPage key="list" kind="LIST" />,
    handle: handle({ title: "projects.newList" }),
  },
  {
    path: "folders",
    element: <FoldersPage />,
    handle: handle({ title: "folders.title" }),
  },
  {
    // A share from another app (H3), from the service worker with the id of its content.
    path: "share",
    element: <SharePage />,
    handle: handle({ title: "pages.share.title" }),
  },
  {
    // The form of a project (E5): open to anybody signed in, also without access to the project.
    path: "forms/:token",
    element: <FormPage />,
    handle: handle({ title: "pages.form.title" }),
  },
  {
    path: "filters",
    element: <SavedFiltersPage />,
    handle: handle({ title: "pages.savedFilters.title" }),
  },
  {
    path: "filters/:filterId",
    element: <SavedFilterPage />,
    handle: handle({ title: "pages.savedFilters.title" }),
  },
  {
    path: "projects/archived",
    element: <ArchivedProjectsPage />,
    handle: handle({ title: "projects.archived.title" }),
  },
  {
    path: "projects/:projectId",
    element: <ProjectPage />,
    handle: handle({ title: "projects.title" }),
  },
  {
    path: "projects/:projectId/settings",
    element: <ProjectSettingsPage />,
    handle: handle({ title: "projects.settings.title" }),
  },
  {
    path: "projects/:projectId/overview",
    element: <ProjectOverviewPage />,
    handle: handle({ title: "projects.overviewPage.title" }),
  },
  {
    path: "projects/:projectId/notes",
    element: <NotesPage />,
    handle: handle({ title: "notes.heading" }),
  },
  {
    path: "projects/:projectId/notes/:noteId",
    element: <NotePage />,
    handle: handle({ title: "notes.heading" }),
  },
  {
    path: "projects/:projectId/archive",
    element: <ArchivePage />,
    handle: handle({ title: "tasks.archive.title" }),
  },
  {
    path: "projects/:projectId/trash",
    element: <TrashPage />,
    handle: handle({ title: "tasks.bin.title" }),
  },
  {
    path: "tasks/:taskId",
    element: <TaskPage />,
    handle: handle({ title: "tasks.title" }),
  },
  {
    path: "settings",
    element: <SettingsLayout />,
    children: [
      { index: true, element: <SettingsIndex /> },
      {
        path: "appearance",
        element: <AppearancePage />,
        handle: handle({ title: "settings.appearance.title" }),
      },
      {
        path: "work",
        element: <WorkPage />,
        handle: handle({ title: "settings.work.title" }),
      },
      {
        path: "templates",
        element: <TemplatesPage />,
        handle: handle({ title: "settings.templates.title" }),
      },
      {
        path: "profile",
        element: <ProfilePage />,
        handle: handle({ title: "settings.profile.title" }),
      },
      {
        path: "notifications",
        element: <NotificationSettingsPage />,
        handle: handle({ title: "settings.notifications.title" }),
      },
      {
        path: "security",
        element: <SecurityPage />,
        handle: handle({ title: "settings.security.title" }),
      },
      {
        path: "export",
        element: <ExportPage />,
        handle: handle({ title: "settings.export.title" }),
      },
      {
        path: "interfaces",
        element: <InterfacesPage />,
        handle: handle({ title: "settings.webhooks.title" }),
      },
      // Admin areas: members get the not-found page, and the API refuses the data.
      {
        path: "users",
        element: (
          <AdminOnly>
            <UsersPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.users.title" }),
      },
      {
        path: "sign-in",
        element: (
          <AdminOnly>
            <SignInSettingsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.signIn.title" }),
      },
      {
        path: "teams",
        element: (
          <AdminOnly>
            <TeamsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.teams.title" }),
      },
      {
        path: "customers",
        element: (
          <AdminOnly>
            <CustomersPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.customers.title" }),
      },
      {
        path: "labels",
        element: (
          <AdminOnly>
            <LabelsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.labels.title" }),
      },
      {
        path: "ai",
        element: (
          <AdminOnly>
            <AiSettingsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.ai.title" }),
      },
      {
        path: "system",
        element: (
          <AdminOnly>
            <SystemSettingsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.system.title" }),
      },
      {
        path: "projects",
        element: (
          <AdminOnly>
            <OwnerlessProjectsPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.ownerless.title" }),
      },
      {
        path: "audit",
        element: (
          <AdminOnly>
            <AuditPage />
          </AdminOnly>
        ),
        handle: handle({ title: "settings.audit.title" }),
      },
    ],
  },
  {
    path: "*",
    element: <NotFoundPage />,
    handle: handle({ title: "pages.notFound.title" }),
  },
];

/** Plain SPA: route objects with RouterProvider, no server rendering. Paths are English. */
export const routes: RouteObject[] = [
  { path: "/login", element: <LoginPage /> },
  { path: "/change-password", element: <ChangePasswordPage /> },
  { path: "/two-factor-setup", element: <TwoFactorSetupPage /> },
  {
    // Everything below needs a signed-in user.
    element: <RequireAuth />,
    children: [
      // The print view (B9): a sheet of its own, without sidebar, header and bar.
      { path: "/print/*", element: <PrintPage /> },
      { path: "/*", element: <AppShell pages={pages} /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
