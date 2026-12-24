import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useSetTwoFactorPolicy, useTwoFactorPolicy } from "@/auth/two-factor";
import { FormError } from "@/components/form-error";
import { SwitchRow } from "@/components/ui/switch";

import { Group, PageHead } from "./section";

/**
 * Einstellungen → Anmeldung (I4, V26, admins only): the rule for everybody. An admin makes the
 * two-factor sign-in mandatory. In public mode it is mandatory whatever this switch says, and
 * the page says so.
 */
export function SignInSettingsPage() {
  const { t } = useTranslation();
  const policy = useTwoFactorPolicy();
  const change = useSetTwoFactorPolicy();
  const failure = policy.error ?? change.error;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title={t("settings.signIn.title")} hint={t("settings.signIn.hint")} />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {policy.data ? (
        <Group>
          <SwitchRow
            rowClassName="min-h-16 px-4 py-2"
            label={t("settings.users.policy.require")}
            description={t(
              policy.data.publicMode
                ? "settings.users.policy.publicMode"
                : "settings.users.policy.hint",
            )}
            // Shows what was chosen at once; the answer of the server puts it right.
            checked={change.isPending ? change.variables : policy.data.requiredBySetting}
            onCheckedChange={(next) => {
              change.mutate(next);
            }}
          />
        </Group>
      ) : (
        <p role="status">{t("common.loading")}</p>
      )}
    </div>
  );
}
