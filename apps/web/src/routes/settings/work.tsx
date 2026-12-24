import { AI_TONES, type AiTone } from "@hakerl/shared";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useAiStatus } from "@/ai/queries";
import { useUpdateProfile } from "@/auth/auth";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Select } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { OfflineSection } from "@/offline/offline-section";

import { CalendarFeedSection } from "./calendar-feed";
import { ExternalCalendarsSection } from "./external-calendars";
import { MailAddressSection } from "./mail-address";
import { Group, GroupRow, PageHead } from "./section";

/**
 * Einstellungen → Arbeitsweise (plan): the after-hours guard (B13), the keys of
 * one letter (W5) and the voice of the AI in the own plan of the day (K17). Every choice applies at once (V11) and holds for
 * all devices of the user. The voice is offered only while the AI is switched on. Below, the
 * calendar subscription (F4).
 */
export function WorkPage() {
  const { t } = useTranslation();
  const user = useUser();
  const update = useUpdateProfile();
  // The choices show at once, while they are on their way to the server.
  const guard = usePendingChoice(user.afterHoursGuard);
  const singleKeys = usePendingChoice(user.singleKeyShortcuts);
  const tone = usePendingChoice<AiTone>(user.aiTone);
  const ai = useAiStatus();
  const aiOn = ai.data !== undefined && ai.data.blockedBy !== "OFF";
  const toneId = useId();
  const toneHint = useId();
  return (
    <div className="flex flex-col gap-4">
      <PageHead title={t("settings.work.title")} hint={t("settings.work.hint")} />
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.work.guard.label")}
          description={t("settings.work.guard.hint")}
          checked={guard.value}
          onCheckedChange={(next) => {
            update.mutate({ afterHoursGuard: next }, { onSettled: guard.choose(next) });
          }}
        />
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.work.singleKeys.label")}
          description={t("settings.work.singleKeys.hint")}
          checked={singleKeys.value}
          onCheckedChange={(next) => {
            update.mutate({ singleKeyShortcuts: next }, { onSettled: singleKeys.choose(next) });
          }}
        />
        {aiOn ? (
          <GroupRow>
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
              <label htmlFor={toneId} className="font-medium">
                {t("settings.work.tone.label")}
              </label>
              <p id={toneHint} className="text-sm text-muted-foreground">
                {t("settings.work.tone.hint")}
              </p>
            </div>
            <Select
              id={toneId}
              aria-describedby={toneHint}
              className="w-60 max-w-full"
              value={tone.value}
              onValueChange={(next) => {
                update.mutate({ aiTone: next }, { onSettled: tone.choose(next) });
              }}
              options={AI_TONES.map((value) => ({
                value,
                label: t(`settings.work.tone.${value}`),
              }))}
            />
          </GroupRow>
        ) : null}
      </Group>
      <div className="mt-4 flex flex-col gap-8">
        <OfflineSection />
        <CalendarFeedSection />
        <ExternalCalendarsSection />
        <MailAddressSection />
      </div>
    </div>
  );
}
