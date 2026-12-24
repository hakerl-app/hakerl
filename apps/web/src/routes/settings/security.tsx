import type { SessionInfo, SignInEntry } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { PasskeysSection } from "@/auth/passkeys-section";
import { TwoFactorSection } from "@/auth/two-factor-section";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";

import { ApiTokensSection } from "./api-tokens";
import { BrowserExtensionSection } from "./browser-extension";
import { PhoneShortcutSection } from "./phone-shortcut";
import { DataExportSection } from "./data-export";
import { deviceName } from "./device-name";
import { MicrosoftAccountSection } from "./microsoft-account";
import { Badge, Row, PageHead, Section } from "./section";

const SESSIONS_KEY = ["sessions"] as const;

/**
 * Einstellungen → Sicherheit: the two-factor sign-in (I4), the passkeys (I13), the connected Microsoft account (F2),
 * where you are signed in, with the way to end other sessions (I2), the access tokens for scripts (F5) and the last sign-ins (I5).
 */
export function SecurityPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: () => api<SessionInfo[]>("/auth/sessions"),
  });
  const end = useMutation({
    mutationFn: (id: string) => api<undefined>(`/auth/sessions/${id}`, { method: "DELETE" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
  });
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="flex flex-col gap-8">
      <PageHead title={t("settings.security.title")} />
      <TwoFactorSection />
      <PasskeysSection />
      <MicrosoftAccountSection />
      <Section title={t("settings.security.sessions")} hint={t("settings.security.sessionsHint")}>
        <FormError
          message={
            sessions.error
              ? errorMessage(t, sessions.error)
              : end.error
                ? errorMessage(t, end.error)
                : null
          }
        />
        {sessions.isPending ? <p role="status">{t("common.loading")}</p> : null}
        <ul className="flex flex-col gap-2">
          {sessions.data?.map((session) => {
            const device = deviceName(session.userAgent, t("settings.security.unknownDevice"));
            return (
              <Row key={session.id}>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {device}
                    {session.current ? (
                      <Badge tone="accent">{t("settings.security.current")}</Badge>
                    ) : null}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t("settings.security.lastUsed", {
                      date: format.format(new Date(session.lastUsedAt)),
                    })}
                    {session.ip ? ` · ${t("settings.security.address", { ip: session.ip })}` : ""}
                  </span>
                </div>
                {session.current ? null : (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={t("settings.security.endLabel", { device })}
                    disabled={end.isPending}
                    onClick={() => {
                      end.mutate(session.id);
                    }}
                  >
                    {t("settings.security.end")}
                  </Button>
                )}
              </Row>
            );
          })}
        </ul>
      </Section>
      <ApiTokensSection />
      <PhoneShortcutSection />
      <BrowserExtensionSection />
      <SignIns />
      <DataExportSection />
    </div>
  );
}

/** The last sign-ins and failed attempts at the own account (I5). */
function SignIns() {
  const { t, i18n } = useTranslation();
  const signIns = useQuery({
    queryKey: [...SESSIONS_KEY, "sign-ins"],
    queryFn: () => api<SignInEntry[]>("/auth/sign-ins"),
  });
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const what = (entry: SignInEntry) =>
    entry.kind === "LOGIN_SUCCEEDED"
      ? t(
          entry.method === "MICROSOFT"
            ? "settings.security.signInMicrosoft"
            : entry.method === "PASSKEY"
              ? "settings.security.signInPasskey"
              : "settings.security.signInOk",
        )
      : entry.kind === "ACCOUNT_LOCKED"
        ? t("settings.security.signInLocked")
        : t("settings.security.signInFailed", {
            reason: t(`settings.audit.reason.${entry.reason ?? "PASSWORD"}`),
          });
  return (
    <Section title={t("settings.security.signIns")} hint={t("settings.security.signInsHint")}>
      <FormError message={signIns.error ? errorMessage(t, signIns.error) : null} />
      {signIns.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {signIns.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("settings.security.signInsNone")}</p>
      ) : null}
      {signIns.data && signIns.data.length > 0 ? (
        <ol aria-label={t("settings.security.signIns")} className="flex flex-col">
          {signIns.data.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-0.5 border-b py-2 last:border-b-0">
              <span className="font-medium break-words">{what(entry)}</span>
              <span className="text-sm break-words text-muted-foreground">
                <time dateTime={entry.at}>{format.format(new Date(entry.at))}</time>
                {entry.userAgent
                  ? ` · ${deviceName(entry.userAgent, t("settings.security.unknownDevice"))}`
                  : ""}
                {entry.ip ? ` · ${t("settings.security.address", { ip: entry.ip })}` : ""}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </Section>
  );
}
