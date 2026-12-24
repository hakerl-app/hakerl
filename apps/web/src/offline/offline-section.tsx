import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import { Group, Section } from "@/routes/settings/section";

import { switchOff, switchOn } from "./offline";
import { canWorkOffline } from "./settings";
import { useOffline } from "./use-offline";

/** "Offline-Nutzung" (H2): a switch for this device alone, off at first. */
export function OfflineSection() {
  const { t } = useTranslation();
  const user = useUser();
  const queryClient = useQueryClient();
  const { active, entries } = useOffline();
  const possible = canWorkOffline();
  // The switch says "An" only once the app is kept: before that it would promise too much.
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const change = (next: boolean) => {
    setBusy(true);
    setFailed(false);
    (next ? switchOn(queryClient, user.id) : switchOff(user.id))
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Section title={t("offline.settings.title")}>
      <FormError message={failed ? t("offline.settings.failed") : null} />
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("offline.settings.label")}
          description={
            busy
              ? t("offline.settings.busy")
              : possible
                ? t("offline.settings.hint")
                : `${t("offline.settings.hint")} ${t("offline.settings.impossible")}`
          }
          checked={active}
          busy={busy}
          disabled={!possible}
          onCheckedChange={(next) => {
            if (!next && entries.length > 0) setAsking(true);
            else change(next);
          }}
        />
      </Group>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("offline.settings.offTitle")}
        text={t("offline.settings.offText", { count: entries.length })}
        confirmLabel={t("offline.settings.offConfirm")}
        onConfirm={() => {
          setAsking(false);
          change(false);
        }}
      />
    </Section>
  );
}
