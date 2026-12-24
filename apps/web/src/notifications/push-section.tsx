import type { NotificationSettings, NotificationType } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/switch";
import { Group, GroupRow } from "@/routes/settings/section";

import { usePushConfig, usePushDevices, usePushMutations, usePushState } from "./push-queries";

/**
 * The section "Push" of Einstellungen → Benachrichtigungen (D5): this device on or off, the
 * devices that are signed up, and one switch per kind. Without push set up by the admin only a
 * sentence stands here.
 */
export function PushSection({
  settings,
  kinds,
  onSwitch,
}: {
  settings: NotificationSettings;
  kinds: readonly NotificationType[];
  onSwitch: (type: NotificationType, on: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const available = settings.available.push;
  const config = usePushConfig();
  const state = usePushState();
  const devices = usePushDevices(available);
  const { enable, disable, remove } = usePushMutations();
  const failure = enable.error ?? disable.error ?? remove.error;
  const busy = enable.isPending || disable.isPending;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="pb-1 field-label">{t("settings.notifications.push.title")}</legend>
      {available ? (
        <>
          <FormError message={failure ? errorMessage(t, failure) : null} />
          <Group>
            <GroupRow>
              <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                <p className="font-medium">{t("settings.notifications.push.thisDevice")}</p>
                <p role="status" className="text-sm text-muted-foreground">
                  {state.data ? t(`settings.notifications.push.state.${state.data}`) : ""}
                </p>
              </div>
              {state.data === "off" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="ml-auto"
                  loading={busy}
                  disabled={!config.data}
                  onClick={() => {
                    if (config.data) enable.mutate(config.data);
                  }}
                >
                  {t("settings.notifications.push.enable")}
                </Button>
              ) : state.data === "on" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="ml-auto"
                  loading={busy}
                  onClick={() => {
                    disable.mutate(devices.data ?? []);
                  }}
                >
                  {t("settings.notifications.push.disable")}
                </Button>
              ) : null}
            </GroupRow>
          </Group>
          {devices.data && devices.data.length > 0 ? (
            <Group as="ul" label={t("settings.notifications.push.devices")}>
              {devices.data.map((device) => {
                const name = device.label ?? t("settings.notifications.push.device");
                return (
                  <GroupRow as="li" key={device.id}>
                    <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                      <p className="font-medium break-words">{name}</p>
                      <p className="text-sm text-muted-foreground">
                        {device.current
                          ? t("settings.notifications.push.currentSince", {
                              date: date.format(new Date(device.createdAt)),
                            })
                          : t("settings.notifications.push.since", {
                              date: date.format(new Date(device.createdAt)),
                            })}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="plain"
                      tone="quiet"
                      className="ml-auto"
                      aria-label={t("settings.notifications.push.removeLabel", { name })}
                      onClick={() => {
                        // This device also signs off at its push service.
                        if (device.current) disable.mutate(devices.data);
                        else remove.mutate(device.id);
                      }}
                    >
                      {t("settings.notifications.push.remove")}
                    </Button>
                  </GroupRow>
                );
              })}
            </Group>
          ) : null}
          <ul className="flex flex-col">
            {kinds.map((type) => (
              <li key={type} className="border-b py-2">
                <SwitchRow
                  label={t(`settings.notifications.kind.${type}`)}
                  // The same kinds stand under "In der App": the name tells the channel.
                  aria-label={t("settings.notifications.push.byPush", {
                    kind: t(`settings.notifications.kind.${type}`),
                  })}
                  checked={settings.types[type]?.push ?? false}
                  onCheckedChange={(next) => {
                    onSwitch(type, next);
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-muted-foreground">{t("settings.notifications.push.unavailable")}</p>
      )}
    </fieldset>
  );
}
