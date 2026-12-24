import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { SwitchRow } from "@/components/ui/switch";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { Section } from "@/routes/settings/section";

import { useAiStatus, useProjectAi, useSetProjectAi } from "./queries";

/**
 * The AI switch of a project in its settings (K6): the owner, or an admin who may edit the
 * project, allows or forbids the AI for its tasks. Everybody else reads how it stands. While
 * the AI is off for the whole installation there is nothing to switch, and nothing is shown.
 */
export function ProjectAiSection({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const status = useAiStatus();
  const installed = status.data !== undefined && status.data.blockedBy !== "OFF";
  const ai = useProjectAi(projectId, installed);
  const set = useSetProjectAi(projectId);
  // The choice shows at once, while it is on its way.
  const enabled = usePendingChoice(ai.data?.enabled ?? true);
  if (!installed || !ai.data) return null;
  return (
    <Section title={t("projects.ai.title")} hint={t("projects.ai.hint")}>
      <FormError message={set.error ? errorMessage(t, set.error) : null} />
      {ai.data.canChange ? (
        <SwitchRow
          label={t("projects.ai.enable")}
          checked={enabled.value}
          onCheckedChange={(next) => {
            set.mutate(next, { onSettled: enabled.choose(next) });
          }}
        />
      ) : (
        <p>
          {t(ai.data.enabled ? "projects.ai.on" : "projects.ai.off")}{" "}
          <span className="text-muted-foreground">{t("projects.ai.readOnly")}</span>
        </p>
      )}
    </Section>
  );
}
