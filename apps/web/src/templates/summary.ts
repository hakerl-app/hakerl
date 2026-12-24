import type { ProjectTemplateInfo } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

/** What a project template holds, in one short line. */
export function useTemplateSummary(): (template: ProjectTemplateInfo) => string {
  const { t } = useTranslation();
  return (template) =>
    [
      t(`projects.kind.${template.kind}`),
      t("templateKit.tasks", { count: template.taskCount }),
      ...(template.days > 0 ? [t("templateKit.days", { count: template.days })] : []),
    ].join(" · ");
}
