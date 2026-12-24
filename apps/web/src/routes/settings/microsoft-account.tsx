import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useAuthOptions, useMicrosoftLink } from "@/auth/microsoft";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";

import { Group, GroupRow, Section } from "./section";

/**
 * Einstellungen → Sicherheit, "Microsoft-Konto" (F2): which Microsoft account signs in to the
 * own account, and the way to undo the connection. The next sign-in with Microsoft connects
 * the account again, by its address. Shown where the sign-in with Microsoft is switched on,
 * and wherever a connection is left from before.
 */
export function MicrosoftAccountSection() {
  const { t, i18n } = useTranslation();
  const options = useAuthOptions();
  const { link, unlink } = useMicrosoftLink();
  // After "Trennen" the button is gone: the focus goes to the new state instead.
  const state = useRef<HTMLSpanElement>(null);
  const data = link.data;
  const connected = data?.name !== null && data?.name !== undefined;
  if (!data || (!connected && options.data?.microsoft !== true)) return null;
  const date = data.linkedAt
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
        new Date(data.linkedAt),
      )
    : "";
  return (
    <Section
      title={t("settings.security.microsoft.title")}
      hint={t("settings.security.microsoft.hint")}
    >
      <FormError message={unlink.error ? errorMessage(t, unlink.error) : null} />
      <Group>
        <GroupRow>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span ref={state} tabIndex={-1} className="font-medium break-words outline-none">
              {connected
                ? t("settings.security.microsoft.connected", { name: data.name })
                : t("settings.security.microsoft.notConnected")}
            </span>
            <span className="text-sm break-words text-muted-foreground">
              {connected
                ? t("settings.security.microsoft.since", { date })
                : t("settings.security.microsoft.notConnectedHint")}
            </span>
          </div>
          {connected ? (
            <ConfirmAction
              confirmLabel={t("settings.security.microsoft.unlinkConfirm")}
              pending={unlink.isPending}
              onConfirm={() => {
                unlink.mutate(undefined, {
                  onSuccess: () => {
                    requestAnimationFrame(() => state.current?.focus());
                  },
                });
              }}
            >
              {t("settings.security.microsoft.unlink")}
            </ConfirmAction>
          ) : null}
        </GroupRow>
      </Group>
    </Section>
  );
}
