import { ArchiveIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Row, Section } from "@/routes/settings/section";

import { useArchivedProjects, useProjectArchive } from "./queries";
import { EmptyState } from "@/components/empty-state";
import { ProjectKindIcon } from "./project-kind-icon";

/**
 * The archived projects and lists the user can see (C5). Each opens for reading; its owner
 * brings it back.
 */
export function ArchivedProjectsPage() {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const archived = useArchivedProjects();
  const { restore } = useProjectArchive();
  const [restored, setRestored] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const day = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeZone: user.timezone,
  });

  /**
   * A restored project leaves the page. The focus goes to the entry that takes its place, or
   * to the message when the archive is empty.
   */
  const refocus = useRef<number | null>(null);
  const busy = restore.isPending || archived.isFetching;
  useEffect(() => {
    const place = refocus.current;
    if (place === null || busy) return;
    refocus.current = null;
    const links = [...(list.current?.querySelectorAll<HTMLElement>("a[data-entry]") ?? [])];
    (links[Math.min(place, links.length - 1)] ?? status.current)?.focus();
  }, [busy, archived.data]);

  const failure = archived.error ?? restore.error;
  return (
    <div className="flex max-w-180 flex-col gap-8">
      <Section title={t("projects.archived.heading")} hint={t("projects.archived.hint")}>
        <FormError message={failure ? errorMessage(t, failure) : null} />
        {archived.isPending ? <p role="status">{t("common.loading")}</p> : null}
        {archived.data?.length === 0 ? (
          <EmptyState
            icon={ArchiveIcon}
            level={3}
            title={t("empty.projectArchive.title")}
            text={t("empty.projectArchive.text")}
            action={
              <Button asChild variant="secondary">
                <Link to="/projects">{t("empty.projectArchive.action")}</Link>
              </Button>
            }
          />
        ) : null}
        <p
          ref={status}
          role="status"
          tabIndex={-1}
          className={restored ? "font-medium" : "sr-only"}
        >
          {restored ? t("projects.archived.restored", { name: restored }) : ""}
        </p>
        <ul ref={list} className="flex flex-col gap-2">
          {archived.data?.map((project, place) => {
            return (
              <Row key={project.id}>
                <div className="flex min-w-0 flex-1 basis-56 flex-col">
                  <Link
                    data-entry
                    to={`/projects/${project.id}`}
                    className="flex min-h-11 items-center gap-2 rounded-md font-medium break-words text-secondary-foreground underline"
                  >
                    <ProjectKindIcon project={project} className="size-4.5" />
                    {project.name}
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    {t(`projects.kind.${project.kind}`)}
                    {" · "}
                    {t("projects.archived.owner", { name: project.owner.name })}
                    {project.archivedAt
                      ? ` · ${t("projects.archived.since", { date: day.format(new Date(project.archivedAt)) })}`
                      : ""}
                  </span>
                </div>
                {project.owner.id === user.id ? (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={t("projects.archived.restoreLabel", { name: project.name })}
                    disabled={restore.isPending}
                    onClick={() => {
                      refocus.current = place;
                      restore.mutate(project.id, {
                        onSuccess: () => {
                          setRestored(project.name);
                        },
                      });
                    }}
                  >
                    {t("projects.archived.restore")}
                  </Button>
                ) : null}
              </Row>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}
