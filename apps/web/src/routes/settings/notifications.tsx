import { EMAIL_MODES, type NotificationType } from "@hakerl/shared";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Segmented } from "@/components/ui/checkbox";
import { SwitchRow } from "@/components/ui/switch";
import { ADMIN_NOTIFICATIONS, NOTIFICATION_ORDER } from "@/notifications/notification-text";
import { PushSection } from "@/notifications/push-section";
import { useNotificationSettings, useUpdateNotificationSettings } from "@/notifications/queries";

import { PageHead } from "./section";

/** What the Teams channel of a project reports (spec 7). */
const TEAMS_KINDS = ["TASK_CREATED", "TASK_DONE", "OVERDUE"] as const;

/**
 * Einstellungen → Benachrichtigungen (spec 7 and 8): one section per channel, one
 * switch per kind of event in it. A switch saves at once.
 */
export function NotificationSettingsPage() {
  const { t } = useTranslation();
  const settings = useNotificationSettings();
  const update = useUpdateNotificationSettings();
  const failure = settings.error ?? update.failure;
  // The server names the kinds this user can be told about in the app: the kinds about the
  // AI budget reach admins only, a new task goes to the Teams channel only.
  const types = settings.data?.types;
  const kindsWith = (channel: "inApp" | "email" | "push") =>
    [...NOTIFICATION_ORDER, ...ADMIN_NOTIFICATIONS].filter(
      (type) => types?.[type]?.[channel] !== undefined,
    );
  const kinds = kindsWith("inApp");
  const modeId = useId();

  return (
    <div className="flex flex-col gap-4">
      <PageHead title={t("settings.notifications.title")} hint={t("settings.notifications.hint")} />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {settings.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {settings.data ? (
        <fieldset>
          <legend className="pb-1 field-label">{t("settings.notifications.inApp")}</legend>
          <ul className="flex flex-col">
            {kinds.map((type) => (
              <li key={type} className="border-b py-2">
                {/* The name of the switch is the kind; the sentence below describes it. */}
                <SwitchRow
                  label={t(`settings.notifications.kind.${type}`)}
                  description={t(`settings.notifications.about.${type}`)}
                  checked={settings.data.types[type]?.inApp ?? false}
                  onCheckedChange={(next) => {
                    update.change(type, "inApp", next);
                  }}
                />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      {settings.data ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-1 field-label">{t("settings.notifications.email.title")}</legend>
          {settings.data.available.email ? (
            <>
              <div className="flex flex-col gap-1.5">
                <p id={modeId} className="field-label">
                  {t("settings.notifications.email.mode")}
                </p>
                <Segmented
                  name="email-mode"
                  aria-labelledby={modeId}
                  className="self-start max-sm:self-stretch"
                  value={settings.data.emailMode}
                  onValueChange={(next) => {
                    update.changeMode(next, settings.data.emailMode);
                  }}
                  options={EMAIL_MODES.map((mode) => ({
                    value: mode,
                    label: t(`settings.notifications.email.${mode}`),
                  }))}
                />
                <p className="text-sm text-muted-foreground">
                  {t("settings.notifications.email.modeHint")}
                </p>
              </div>
              <ul className="flex flex-col">
                {kindsWith("email").map((type: NotificationType) => (
                  <li key={type} className="border-b py-2">
                    <SwitchRow
                      label={t(`settings.notifications.kind.${type}`)}
                      // The same kinds stand under "In der App": the name tells the channel.
                      aria-label={t("settings.notifications.email.byMail", {
                        kind: t(`settings.notifications.kind.${type}`),
                      })}
                      checked={settings.data.types[type]?.email ?? false}
                      onCheckedChange={(next) => {
                        update.change(type, "email", next);
                      }}
                    />
                  </li>
                ))}
                <li className="border-b py-2">
                  <SwitchRow
                    label={t("settings.notifications.email.week")}
                    description={t("settings.notifications.email.weekHint")}
                    checked={settings.data.weekMail}
                    onCheckedChange={update.changeWeekMail}
                  />
                </li>
              </ul>
            </>
          ) : (
            <p className="text-muted-foreground">{t("settings.notifications.email.unavailable")}</p>
          )}
        </fieldset>
      ) : null}
      {settings.data && settings.data.teamsProjects.length > 0 ? (
        // Only for the owner of a project with a Teams channel: the switches act there (D10).
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-1 field-label">{t("settings.notifications.teams.title")}</legend>
          <p className="text-muted-foreground">{t("settings.notifications.teams.hint")}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {settings.data.teamsProjects.map((project) => (
              <li key={project.id}>
                <Link
                  to={`/projects/${project.id}/settings`}
                  className="inline-flex min-h-11 items-center font-medium text-secondary-foreground underline"
                >
                  {project.name}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="flex flex-col">
            {TEAMS_KINDS.map((type) => (
              <li key={type} className="border-b py-2">
                <SwitchRow
                  label={t(`settings.notifications.kind.${type}`)}
                  // The same kinds stand under the other channels: the name tells this one.
                  aria-label={t("settings.notifications.teams.inTeams", {
                    kind: t(`settings.notifications.kind.${type}`),
                  })}
                  checked={settings.data.types[type]?.teams ?? false}
                  onCheckedChange={(next) => {
                    update.change(type, "teams", next);
                  }}
                />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      {settings.data ? (
        <PushSection
          settings={settings.data}
          kinds={kindsWith("push")}
          onSwitch={(type, next) => {
            update.change(type, "push", next);
          }}
        />
      ) : null}
    </div>
  );
}
