import { type SyntheticEvent, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useUpdateProfile } from "@/auth/auth";
import { ChangePasswordForm } from "@/auth/change-password-form";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";

import { PageHead, Section } from "./section";

/** Einstellungen → Profil (J5): name, initials, time zone and password. */
export function ProfilePage() {
  const { t } = useTranslation();
  const user = useUser();
  const update = useUpdateProfile();
  const [name, setName] = useState(user.name);
  const [initials, setInitials] = useState(user.initials);
  const [timezone, setTimezone] = useState(user.timezone);
  const timezoneId = useId();
  const timezones = useMemo(() => {
    const known = Intl.supportedValuesOf("timeZone");
    return known.includes(user.timezone) ? known : [user.timezone, ...known];
  }, [user.timezone]);

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    update.mutate({ name, initials, timezone });
  };

  return (
    <div className="flex max-w-140 flex-col gap-8">
      <PageHead title={t("settings.profile.title")} />
      <Section title={t("settings.profile.heading")}>
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <FormError message={update.error ? errorMessage(t, update.error) : null} />
          <FormField
            label={t("settings.profile.email")}
            hint={t("settings.profile.emailHint")}
            type="email"
            value={user.email}
            readOnly
          />
          <FormField
            label={t("settings.profile.name")}
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <FormField
            label={t("settings.profile.initials")}
            hint={t("settings.profile.initialsHint")}
            name="initials"
            required
            maxLength={4}
            value={initials}
            onChange={(event) => {
              setInitials(event.target.value);
            }}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={timezoneId} className="field-label">
              {t("settings.profile.timezone")}
            </label>
            <Select
              id={timezoneId}
              value={timezone}
              onValueChange={setTimezone}
              options={timezones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
            />
          </div>
          <Button
            type="submit"
            // As wide as its words (V2), not as wide as the form.
            className="self-start"
            disabled={update.isPending || !name.trim() || !initials.trim()}
          >
            {t("common.save")}
          </Button>
          <p role="status" className="text-muted-foreground">
            {update.isSuccess ? t("common.saved") : ""}
          </p>
        </form>
      </Section>

      <Section title={t("settings.profile.password")}>
        <ChangePasswordForm currentLabel={t("auth.currentPassword")} narrowButton />
      </Section>
    </div>
  );
}
