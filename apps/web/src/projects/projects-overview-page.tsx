import {
  ArchiveIcon,
  ChevronRightIcon,
  FilterIcon,
  FolderCogIcon,
  FolderIcon,
  ListPlusIcon,
  PlusIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { FolderMenu } from "@/folders/folder-menu";
import { useFolders } from "@/folders/queries";
import { cn } from "@/lib/utils";

import { type ProjectNode, projectTree } from "./project-tree";
import { useProjects } from "./queries";
import { GroupHead } from "@/components/group-head";
import { ProjectKindIcon } from "./project-kind-icon";

const LIST = "flex flex-col divide-y overflow-hidden rounded-lg border bg-card";
const MORE =
  "flex min-h-11 items-center gap-2.5 rounded-md px-2.5 font-medium text-secondary-foreground hover:bg-muted";

/**
 * All projects and lists the user can see, in the user's folders: the page behind "Projekte"
 * in the bar of the phone (H1). It shows what the sidebar shows, as a page of its own, and
 * leads to everything that adds to it or arranges it.
 */
export function ProjectsOverviewPage() {
  const { t } = useTranslation();
  const projects = useProjects();
  const folders = useFolders();
  const looseId = useId();
  const failure = projects.error ?? folders.error;
  const byId = new Map(projects.data?.map((project) => [project.id, project]));
  const filed = new Set(folders.data?.flatMap((folder) => folder.projectIds));
  // Subprojects (C9) follow their project, indented; the folder comes first (B5).
  const tree = projectTree(projects.data ?? [], filed);
  const flat = (nodes: readonly ProjectNode[], depth = 0): { node: ProjectNode; depth: number }[] =>
    nodes.flatMap((node) => [{ node, depth }, ...flat(node.children, depth + 1)]);
  const loose = flat(tree.roots);
  // Without the projects nothing is known about what lies in a folder: no folder is shown,
  // rather than every folder as empty.
  const shownFolders = projects.data ? (folders.data ?? []) : [];

  const row = ({ node, depth }: { node: ProjectNode; depth: number }): ReactNode => {
    const { project } = node;
    const parent = depth > 0 ? byId.get(project.parentId ?? "") : undefined;
    return (
      <li key={project.id}>
        <Link
          to={`/projects/${project.id}`}
          className={cn(
            "flex min-h-14 items-center gap-3 py-2 pr-3 hover:bg-muted",
            depth === 0 ? "pl-3" : depth === 1 ? "pl-9" : "pl-15",
          )}
        >
          <ProjectKindIcon project={project} className="size-5 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium break-words">{project.name}</span>
            {/* Kind and visibility in words; the sidebar shows them as icons only. */}
            <span className="text-sm text-muted-foreground">
              {parent ? `${t("projects.inParent", { name: parent.name })} · ` : null}
              {t(`projects.kind.${project.kind}`)}
              {" · "}
              {project.visibility === "PRIVATE" ? t("projects.private") : t("projects.team")}
            </span>
          </span>
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </li>
    );
  };

  return (
    <div className="flex max-w-180 flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/projects/new">
            <PlusIcon aria-hidden="true" />
            {t("nav.newProject")}
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link to="/lists/new">
            <ListPlusIcon aria-hidden="true" />
            {t("nav.newList")}
          </Link>
        </Button>
      </div>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {projects.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {projects.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("projects.overview.empty")}</p>
      ) : null}

      {shownFolders.map((folder) => {
        const inside = flat(
          folder.projectIds.flatMap((id) => {
            const node = byId.has(id) ? tree.nodeOf(id) : undefined;
            return node ? [node] : [];
          }),
        );
        return (
          <FolderSection
            key={folder.id}
            title={
              <>
                <FolderIcon aria-hidden="true" className="size-4.5 shrink-0" />
                <span className="sr-only">{t("projects.overview.folder")} </span>
                {folder.name}
              </>
            }
          >
            {inside.length === 0 ? (
              // Empty: the way to fill it, as in the sidebar (V63).
              <FolderMenu
                folder={folder}
                trigger={
                  <Button
                    type="button"
                    variant="plain"
                    tone="quiet"
                    className="self-start"
                    aria-label={t("folders.createHereIn", { name: folder.name })}
                  >
                    <PlusIcon aria-hidden="true" />
                    {t("folders.createHere")}
                  </Button>
                }
              />
            ) : (
              <ul className={LIST}>{inside.map(row)}</ul>
            )}
          </FolderSection>
        );
      })}

      {loose.length === 0 ? null : shownFolders.length === 0 ? (
        // Without folders the list needs no heading of its own: the page names it.
        <ul aria-label={t("nav.projects")} className={LIST}>
          {loose.map(row)}
        </ul>
      ) : (
        <section aria-labelledby={looseId} className="flex flex-col gap-2">
          <GroupHead id={looseId} count={loose.length}>
            {t("projects.overview.loose")}
          </GroupHead>
          <ul className={LIST}>{loose.map(row)}</ul>
        </section>
      )}

      <ul className="flex flex-col gap-0.5">
        <li>
          <Link to="/folders" className={MORE}>
            <FolderCogIcon aria-hidden="true" className="size-4.5 shrink-0" />
            {t("nav.foldersManage")}
          </Link>
        </li>
        <li>
          <Link to="/filters" className={MORE}>
            <FilterIcon aria-hidden="true" className="size-4.5 shrink-0" />
            {t("savedFilters.heading")}
          </Link>
        </li>
        <li>
          <Link to="/projects/archived" className={MORE}>
            <ArchiveIcon aria-hidden="true" className="size-4.5 shrink-0" />
            {t("nav.archivedProjects")}
          </Link>
        </li>
      </ul>
    </div>
  );
}

/** One folder with what lies in it. */
function FolderSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <GroupHead id={headingId}>
        {/* A long name without spaces breaks too, instead of reaching past the page. */}
        <span className="flex min-w-0 items-center gap-2 wrap-anywhere">{title}</span>
      </GroupHead>
      {children}
    </section>
  );
}
