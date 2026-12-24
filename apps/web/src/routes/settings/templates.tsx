import type { ProjectTemplateInfo, TaskTemplateInfo } from "@hakerl/shared";
import { LayoutTemplateIcon, LockIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { InlineName } from "@/components/inline-name";
import { ConfirmDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import {
  type TemplateKind,
  useProjectTemplates,
  useTaskTemplates,
  useTemplateMutations,
} from "@/templates/queries";
import { useTemplateSummary } from "@/templates/summary";

import { Group, GroupRow, PageHead, Section } from "./section";

type Listed = TaskTemplateInfo | ProjectTemplateInfo;

/**
 * Einstellungen → Vorlagen (E1, E2): the task and project templates the user sees, their own
 * and those of the team. The owner renames a template in its row, shares it with the team or
 * keeps it private, and deletes it; the templates of others are listed with their owner.
 * Templates are made with "Als Vorlage speichern" in the menu of a task or a project.
 */
export function TemplatesPage() {
  const { t } = useTranslation();
  const tasks = useTaskTemplates();
  const projects = useProjectTemplates();
  const summary = useTemplateSummary();
  return (
    <div className="flex flex-col gap-6">
      <PageHead title={t("settings.templates.title")} hint={t("settings.templates.hint")} />
      <TemplateSection
        kind="task"
        title={t("templateKit.taskHeading")}
        templates={tasks.data}
        pending={tasks.isPending}
        error={tasks.error}
        detail={(template) => {
          const { content } = template as TaskTemplateInfo;
          return [
            content.title,
            ...(content.subtasks.length > 0
              ? [t("templateKit.subtasks", { count: content.subtasks.length })]
              : []),
          ];
        }}
      />
      <TemplateSection
        kind="project"
        title={t("templateKit.projectHeading")}
        templates={projects.data}
        pending={projects.isPending}
        error={projects.error}
        detail={(template) => [summary(template as ProjectTemplateInfo)]}
      />
    </div>
  );
}

function TemplateSection({
  kind,
  title,
  templates,
  pending,
  error,
  detail,
}: {
  kind: TemplateKind;
  title: string;
  templates: readonly Listed[] | undefined;
  pending: boolean;
  error: Error | null;
  /** What the template holds, in short parts of a line. */
  detail: (template: Listed) => string[];
}) {
  const { t } = useTranslation();
  const { update, remove } = useTemplateMutations(kind);
  // Names change in their row; how that went is said there (V11).
  const { update: rename } = useTemplateMutations(kind);
  const [deleting, setDeleting] = useState<Listed | null>(null);
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const failure = error ?? update.error ?? remove.error;
  return (
    <Section title={title}>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {pending ? <p role="status">{t("common.loading")}</p> : null}
      {templates?.length === 0 ? (
        <EmptyState
          icon={LayoutTemplateIcon}
          level={4}
          title={t(kind === "task" ? "empty.taskTemplates.title" : "empty.projectTemplates.title")}
          text={t(kind === "task" ? "empty.taskTemplates.text" : "empty.projectTemplates.text")}
        />
      ) : null}
      {templates && templates.length > 0 ? (
        <Group as="ul" label={title}>
          {templates.map((template) => (
            <GroupRow as="li" key={template.id} className="min-h-13">
              <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
                <LayoutTemplateIcon
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted-foreground"
                />
                {/* The name takes the row up to the menu; cut only when it does not fit (V60). */}
                <div className="flex min-w-0 flex-1 flex-col">
                  {template.mine ? (
                    <InlineName
                      value={template.name}
                      maxLength={100}
                      label={t("settings.renameLabel", { name: template.name })}
                      fieldLabel={t("templateKit.nameOf", { name: template.name })}
                      onSave={(name) => rename.mutateAsync({ id: template.id, changes: { name } })}
                    />
                  ) : (
                    <span className="font-medium break-words">{template.name}</span>
                  )}
                  <span className="text-sm break-words text-muted-foreground">
                    {[
                      ...detail(template),
                      template.visibility === "TEAM"
                        ? t("templateKit.team")
                        : t("templateKit.private"),
                      ...(template.mine
                        ? []
                        : [t("templateKit.by", { name: template.owner.name })]),
                    ].join(" · ")}
                  </span>
                </div>
              </div>
              {template.mine ? (
                <div className="ml-auto flex items-center gap-1">
                  <RowMenu
                    ref={(button) => {
                      if (button) menus.current.set(template.id, button);
                      else menus.current.delete(template.id);
                    }}
                    label={t("settings.menuOf", { name: template.name })}
                    entries={[
                      template.visibility === "TEAM"
                        ? {
                            label: t("templateKit.makePrivate"),
                            icon: LockIcon,
                            disabled: update.isPending,
                            onSelect: () => {
                              update.mutate({
                                id: template.id,
                                changes: { visibility: "PRIVATE" },
                              });
                            },
                          }
                        : {
                            label: t("templateKit.share"),
                            icon: UsersIcon,
                            disabled: update.isPending,
                            onSelect: () => {
                              update.mutate({ id: template.id, changes: { visibility: "TEAM" } });
                            },
                          },
                      {
                        label: t("common.delete"),
                        icon: Trash2Icon,
                        danger: true,
                        handsOn: true,
                        onSelect: () => {
                          setDeleting(template);
                        },
                      },
                    ]}
                  />
                </div>
              ) : null}
            </GroupRow>
          ))}
        </Group>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t("templateKit.deleteTitle", { name: deleting?.name ?? "" })}
        text={t("templateKit.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        // The row is gone after deleting: the focus goes to the menu of another row.
        returnFocus={() =>
          [...menus.current.entries()].find(([id]) => id !== deleting?.id)?.[1] ??
          document.getElementById("main")
        }
        onConfirm={() => {
          if (!deleting) return;
          const id = deleting.id;
          remove.mutate(id, {
            onSuccess: () => {
              menus.current.delete(id);
            },
            onSettled: () => {
              setDeleting(null);
            },
          });
        }}
      />
    </Section>
  );
}
