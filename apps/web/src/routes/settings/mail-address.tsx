import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { ConfirmAction } from "@/components/confirm-action";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";

import { useMailAddress } from "./mail-tasks";
import { Section } from "./section";

/**
 * Einstellungen → Arbeitsweise, "Aufgaben per E-Mail" (F6): the own address of the mailbox
 * for tasks, to copy into the address book. A new address ends the old one; that asks twice.
 */
export function MailAddressSection() {
  const { t } = useTranslation();
  const user = useUser();
  const { address, renew } = useMailAddress();
  const shown = useRef<HTMLElement>(null);
  const error = address.error ?? renew.error;
  const value = address.data?.address ?? null;
  return (
    <Section title={t("settings.mailTasks.title")} hint={t("settings.mailTasks.hint")}>
      <FormError message={error ? errorMessage(t, error) : null} />
      {address.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {address.data && value === null ? (
        <p className="text-muted-foreground">{t("settings.mailTasks.none")}</p>
      ) : null}
      {value ? (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="field-label">{t("settings.mailTasks.address")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <code
                ref={shown}
                tabIndex={-1}
                className="min-w-0 flex-1 font-mono text-sm break-all outline-none"
              >
                {value}
              </code>
              <CopyButton value={value} what={t("settings.mailTasks.what")} />
            </div>
            <p className="text-sm text-muted-foreground">
              {t("settings.mailTasks.from", { email: user.email })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ConfirmAction
              confirmLabel={t("settings.mailTasks.renewConfirm")}
              pending={renew.isPending}
              onConfirm={() => {
                renew.mutate(undefined, {
                  onSuccess: () => {
                    // The new address takes the place of the button.
                    shown.current?.focus();
                  },
                });
              }}
            >
              {t("settings.mailTasks.renew")}
            </ConfirmAction>
            <p className="text-sm text-muted-foreground">{t("settings.mailTasks.renewHint")}</p>
          </div>
        </>
      ) : null}
    </Section>
  );
}
