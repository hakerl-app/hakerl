import {
  MAIL_DROP_REASONS,
  MAIL_INBOX_SECURITIES,
  type MailInboxInfo,
  type MailInboxSecurity,
  type MailInboxStatus,
  type SystemInfo,
  updateMailInboxSchema,
} from "@hakerl/shared";
import { TriangleAlertIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage, mailboxError } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { SwitchRow } from "@/components/ui/switch";
import { useSavedHint } from "@/lib/use-saved-hint";

import { useMailInbox } from "./mail-tasks";
import { Group, GroupRow, Section } from "./section";

/** The usual port of each kind of encryption. */
const USUAL_PORT: Record<MailInboxSecurity, string> = { TLS: "993", STARTTLS: "143", NONE: "143" };

/**
 * Einstellungen → System, "Postfach für Aufgaben" (F6): the IMAP mailbox that belongs to
 * Hakerl, the two switches, the test of the connection and what the fetching did today. The
 * password is never shown again.
 */
export function MailInboxSystemSection({ info }: { info: SystemInfo }) {
  const { t } = useTranslation();
  const inbox = useMailInbox();
  // Lives here: the form below starts anew once another mailbox is stored.
  const saved = useSavedHint();
  const failure = inbox.info.error ?? inbox.save.error ?? inbox.remove.error;
  const settings = inbox.info.data?.settings ?? null;
  return (
    <Section
      title={t("settings.system.mailInbox.title")}
      hint={t("settings.system.mailInbox.hint")}
    >
      {info.secretConfigured ? null : (
        <p className="flex items-start gap-2 rounded-lg border p-3 font-medium">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span>{t("settings.system.mailInbox.noSecret")}</span>
        </p>
      )}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {inbox.info.data ? (
        <>
          {settings ? <MailInboxSwitches info={inbox.info.data} inbox={inbox} /> : null}
          {settings ? null : (
            <p className="text-muted-foreground">{t("settings.system.mailInbox.none")}</p>
          )}
          <MailInboxForm
            key={settings ? `${settings.host}/${settings.user}/${settings.address}` : "new"}
            stored={inbox.info.data}
            canStorePassword={info.secretConfigured}
            inbox={inbox}
            saved={saved}
          />
          {settings ? <MailInboxCheck inbox={inbox} status={inbox.info.data.status} /> : null}
        </>
      ) : null}
    </Section>
  );
}

type Inbox = ReturnType<typeof useMailInbox>;

/** "Mails abrufen" and "Persönliche Adresse verlangen", each saved at once. */
function MailInboxSwitches({ info, inbox }: { info: MailInboxInfo; inbox: Inbox }) {
  const { t } = useTranslation();
  const settings = info.settings;
  if (!settings) return null;
  const { hasPassword: _hasPassword, passwordHint: _passwordHint, ...kept } = settings;
  const change = (next: Partial<Pick<typeof kept, "enabled" | "requireKey">>) => {
    inbox.save.mutate({ ...kept, ...next });
  };
  return (
    <Group>
      <SwitchRow
        rowClassName="min-h-16 px-4 py-2"
        label={t("settings.system.mailInbox.enabled")}
        description={t("settings.system.mailInbox.enabledHint")}
        checked={settings.enabled}
        busy={inbox.save.isPending}
        onCheckedChange={(enabled) => {
          change({ enabled });
        }}
      />
      <SwitchRow
        rowClassName="min-h-16 px-4 py-2"
        label={t("settings.system.mailInbox.requireKey")}
        description={t("settings.system.mailInbox.requireKeyHint")}
        checked={settings.requireKey}
        busy={inbox.save.isPending}
        onCheckedChange={(requireKey) => {
          change({ requireKey });
        }}
      />
    </Group>
  );
}

function MailInboxForm({
  stored,
  canStorePassword,
  inbox,
  saved,
}: {
  stored: MailInboxInfo;
  canStorePassword: boolean;
  inbox: Inbox;
  saved: ReturnType<typeof useSavedHint>;
}) {
  const { t } = useTranslation();
  const securityId = useId();
  const current = stored.settings;
  const [address, setAddress] = useState(current?.address ?? "");
  const [host, setHost] = useState(current?.host ?? "");
  const [port, setPort] = useState(String(current?.port ?? 993));
  const [security, setSecurity] = useState<MailInboxSecurity>(current?.security ?? "TLS");
  const [user, setUser] = useState(current?.user ?? "");
  const [password, setPassword] = useState("");
  const [folder, setFolder] = useState(current?.folder ?? "INBOX");
  const [tried, setTried] = useState(false);

  const body = {
    // A new mailbox starts switched off: first test, then switch on.
    enabled: current?.enabled ?? false,
    address: address.trim(),
    host: host.trim(),
    port: /^\d{1,5}$/.test(port.trim()) ? Number(port.trim()) : Number.NaN,
    security,
    user: user.trim(),
    ...(password === "" ? {} : { password }),
    folder: folder.trim(),
    requireKey: current?.requireKey ?? true,
  };
  const wrong = (field: keyof typeof body, message: string) =>
    tried && !updateMailInboxSchema.shape[field].safeParse(body[field]).success
      ? message
      : undefined;
  // The stored password goes only to the server it was given for (as the API insists).
  const sameServer =
    current !== null &&
    body.host === current.host &&
    body.port === current.port &&
    security === current.security &&
    body.user === current.user;
  const passwordNeeded = password === "" && !(sameServer && current.hasPassword);
  const valid = updateMailInboxSchema.safeParse(body).success && !passwordNeeded;
  const changed =
    current === null
      ? address.trim() !== "" || host.trim() !== "" || user.trim() !== "" || password !== ""
      : !sameServer ||
        password !== "" ||
        body.address !== current.address ||
        body.folder !== current.folder;

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid) return;
    inbox.save.mutate(updateMailInboxSchema.parse(body), {
      onSuccess: () => {
        setPassword("");
        setTried(false);
        saved.flash();
      },
    });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <FormField
        label={t("settings.system.mailInbox.address")}
        hint={t("settings.system.mailInbox.addressHint")}
        type="email"
        autoComplete="off"
        spellCheck={false}
        placeholder="aufgaben@example.at"
        error={wrong("address", t("settings.system.mailInbox.invalidAddress"))}
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
      />
      <div className="flex flex-wrap gap-4">
        <FormField
          label={t("settings.system.mailInbox.host")}
          className="min-w-0"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          placeholder="imap.example.at"
          error={wrong("host", t("settings.system.mailInbox.invalidHost"))}
          value={host}
          onChange={(event) => {
            setHost(event.target.value);
          }}
        />
        <FormField
          label={t("settings.system.mailInbox.port")}
          className="max-w-28"
          inputMode="numeric"
          error={wrong("port", t("settings.system.mailInbox.invalidPort"))}
          value={port}
          onChange={(event) => {
            setPort(event.target.value);
          }}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <p id={securityId} className="field-label">
          {t("settings.system.mailInbox.security")}
        </p>
        <Segmented
          name="mail-inbox-security"
          aria-labelledby={securityId}
          className="self-start"
          value={security}
          onValueChange={(next) => {
            setSecurity(next);
            // The usual port goes along, unless another one was typed.
            if (port === "993" || port === "143") setPort(USUAL_PORT[next]);
          }}
          options={MAIL_INBOX_SECURITIES.map((value) => ({
            value,
            label: t(`settings.system.mailInbox.securities.${value}`),
          }))}
        />
        <p className="text-sm text-muted-foreground">
          {security === "NONE"
            ? t("settings.system.mailInbox.securityNone")
            : t("settings.system.mailInbox.securityHint")}
        </p>
      </div>
      <FormField
        label={t("settings.system.mailInbox.user")}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        error={wrong("user", t("settings.system.mailInbox.required"))}
        value={user}
        onChange={(event) => {
          setUser(event.target.value);
        }}
      />
      {canStorePassword ? (
        <FormField
          label={t("settings.system.mailInbox.password")}
          type="password"
          autoComplete="new-password"
          hint={
            current?.hasPassword
              ? current.passwordHint
                ? t("settings.system.mailInbox.passwordStored", { hint: current.passwordHint })
                : t("settings.system.mailInbox.passwordStoredShort")
              : t("settings.system.mailInbox.passwordNone")
          }
          error={
            tried && passwordNeeded
              ? t(
                  current?.hasPassword
                    ? "settings.system.mailInbox.passwordAgain"
                    : "settings.system.mailInbox.passwordRequired",
                )
              : undefined
          }
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      ) : null}
      <FormField
        label={t("settings.system.mailInbox.folder")}
        hint={t("settings.system.mailInbox.folderHint")}
        autoComplete="off"
        spellCheck={false}
        error={wrong("folder", t("settings.system.mailInbox.invalidFolder"))}
        value={folder}
        onChange={(event) => {
          setFolder(event.target.value);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          loading={inbox.save.isPending}
          disabled={!changed || !canStorePassword}
        >
          {t("common.save")}
        </Button>
        <SavedHint shown={saved.shown} />
        {current ? (
          <div className="ml-auto flex flex-wrap items-center gap-1">
            {/* Quiet first; the second step, "Wirklich entfernen", is red (Gestaltung 2). */}
            <ConfirmAction
              variant="plain"
              label={t("settings.system.mailInbox.remove")}
              confirmLabel={t("settings.system.mailInbox.removeConfirm")}
              pending={inbox.remove.isPending}
              onConfirm={() => {
                inbox.remove.mutate();
              }}
            >
              {t("settings.system.mailInbox.removeShort")}
            </ConfirmAction>
          </div>
        ) : null}
      </div>
    </form>
  );
}

/** "Verbindung prüfen" and what the fetching did. */
function MailInboxCheck({ inbox, status }: { inbox: Inbox; status: MailInboxStatus }) {
  const { t, i18n } = useTranslation();
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  // The counts belong to a day in UTC; older ones are not "today".
  const today = status.day === new Date().toISOString().slice(0, 10);
  const dropped = MAIL_DROP_REASONS.flatMap((reason) => {
    const count = today ? (status.dropped[reason] ?? 0) : 0;
    return count > 0
      ? [
          t("settings.system.mailInbox.reasonCount", {
            reason: t(`settings.system.mailInbox.reasons.${reason}`),
            count,
          }),
        ]
      : [];
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div>
          <Button
            type="button"
            variant="secondary"
            loading={inbox.test.isPending}
            onClick={() => {
              inbox.test.mutate();
            }}
          >
            {t("settings.system.mailInbox.test")}
          </Button>
        </div>
        <p role="status" className="text-sm">
          {inbox.test.data
            ? t("settings.system.mailInbox.testOk", { count: inbox.test.data.messages })
            : ""}
        </p>
        <FormError message={inbox.test.error ? errorMessage(t, inbox.test.error) : null} />
      </div>
      <Group label={t("settings.system.mailInbox.status")}>
        <GroupRow className="flex-col items-stretch gap-1">
          <p className="font-medium">{t("settings.system.mailInbox.lastRun")}</p>
          <p className="text-sm text-muted-foreground">
            {status.lastRunAt
              ? time.format(new Date(status.lastRunAt))
              : t("settings.system.mailInbox.neverRun")}
          </p>
        </GroupRow>
        {status.lastError ? (
          <GroupRow className="flex-col items-stretch gap-1">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlertIcon aria-hidden="true" className="size-4.5 shrink-0" />
              {t("settings.system.mailInbox.lastError", {
                time: status.lastErrorAt ? time.format(new Date(status.lastErrorAt)) : "",
              })}
            </p>
            <p className="text-sm break-words text-muted-foreground">
              {mailboxError(t, status.lastError)}
            </p>
          </GroupRow>
        ) : null}
        <GroupRow className="flex-col items-stretch gap-1">
          <p className="font-medium">{t("settings.system.mailInbox.today")}</p>
          <p className="text-sm text-muted-foreground">
            {t("settings.system.mailInbox.created", { count: today ? status.created : 0 })}
            {dropped.length > 0
              ? ` ${t("settings.system.mailInbox.dropped", { list: dropped.join(", ") })}`
              : ` ${t("settings.system.mailInbox.noneDropped")}`}
          </p>
        </GroupRow>
      </Group>
    </div>
  );
}
