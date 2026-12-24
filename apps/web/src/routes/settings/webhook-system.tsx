import {
  updateWebhookSettingsSchema,
  WEBHOOK_INTERNAL_HOSTS_MAX,
  type WebhookSettingsInfo,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { SavedHint } from "@/components/saved-hint";
import { Textarea } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { useSavedHint } from "@/lib/use-saved-hint";

import { WEBHOOK_SETTINGS_KEY, WEBHOOK_STATUS_KEY } from "./query-keys";
import { Group, GroupRow, Section } from "./section";

/** The hosts as the field shows them: one a line. */
const asText = (hosts: readonly string[]) => hosts.join("\n");
const hostsOf = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");

/**
 * Einstellungen → System, "Webhooks" (F5): whether users may make webhooks, and the hosts in
 * the own network they may reach anyway (one a line). The switch applies at once; the hosts
 * are saved when the field is left (V11).
 */
export function WebhookSystemSection() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: WEBHOOK_SETTINGS_KEY,
    queryFn: () => api<WebhookSettingsInfo>("/system/webhooks"),
  });
  const saved = useSavedHint();
  const save = useMutation({
    mutationFn: (next: WebhookSettingsInfo) =>
      api<WebhookSettingsInfo>("/system/webhooks", { method: "PUT", body: next }),
    onSuccess: (next) => {
      queryClient.setQueryData(WEBHOOK_SETTINGS_KEY, next);
      void queryClient.invalidateQueries({ queryKey: WEBHOOK_STATUS_KEY });
    },
  });
  return (
    <Section title={t("settings.system.webhooks.title")} hint={t("settings.system.webhooks.hint")}>
      <FormError
        message={
          settings.error
            ? errorMessage(t, settings.error)
            : save.error
              ? errorMessage(t, save.error)
              : null
        }
      />
      {settings.data ? (
        <WebhookSystemForm
          stored={settings.data}
          pending={save.isPending}
          savedShown={saved.shown}
          onSave={(next, flash) => {
            save.mutate(next, {
              onSuccess: () => {
                if (flash) saved.flash();
              },
            });
          }}
        />
      ) : null}
    </Section>
  );
}

function WebhookSystemForm({
  stored,
  pending,
  savedShown,
  onSave,
}: {
  stored: WebhookSettingsInfo;
  pending: boolean;
  savedShown: boolean;
  onSave: (next: WebhookSettingsInfo, flash: boolean) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(asText(stored.internalHosts));
  const [tried, setTried] = useState(false);
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const parsed = updateWebhookSettingsSchema.safeParse({
    enabled: stored.enabled,
    internalHosts: hostsOf(text),
  });
  const invalid = tried && !parsed.success;
  const saveHosts = () => {
    setTried(true);
    if (!parsed.success) return;
    if (asText(parsed.data.internalHosts) === asText(stored.internalHosts)) return;
    onSave(parsed.data, true);
    setText(asText(parsed.data.internalHosts));
  };
  return (
    <div className="flex flex-col gap-3">
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.system.webhooks.allow")}
          description={t("settings.system.webhooks.allowHint")}
          checked={stored.enabled}
          busy={pending}
          onCheckedChange={(next) => {
            onSave({ enabled: next, internalHosts: stored.internalHosts }, false);
          }}
        />
        <GroupRow className="flex-col items-stretch gap-1.5">
          <label htmlFor={fieldId} className="font-medium">
            {t("settings.system.webhooks.hosts")}
          </label>
          <Textarea
            id={fieldId}
            rows={3}
            spellCheck={false}
            autoCapitalize="none"
            placeholder="n8n.intern"
            aria-describedby={invalid ? errorId : hintId}
            aria-invalid={invalid || undefined}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setTried(false);
            }}
            onBlur={saveHosts}
          />
          {invalid ? (
            // An error takes the place of the help below the field, as in FormField.
            <p id={errorId} className="text-sm text-destructive">
              {t("settings.system.webhooks.hostsInvalid", { count: WEBHOOK_INTERNAL_HOSTS_MAX })}
            </p>
          ) : (
            <p id={hintId} className="text-sm text-muted-foreground">
              {t("settings.system.webhooks.hostsHint", { count: WEBHOOK_INTERNAL_HOSTS_MAX })}
            </p>
          )}
          <SavedHint shown={savedShown} />
        </GroupRow>
      </Group>
    </div>
  );
}
