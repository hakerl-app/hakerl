import {
  MAIL_SECURITIES,
  type MailSecurity,
  type SystemInfo,
  updateAppSettingsSchema,
  updateMailSettingsSchema,
  updatePushSettingsSchema,
} from "@hakerl/shared";
import { TriangleAlertIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import { useSavedHint } from "@/lib/use-saved-hint";
import { useSystemInfo, useSystemMutations } from "@/system/queries";

import { BackupSection } from "./backup-section";
import { MailInboxSystemSection } from "./mail-inbox-system";
import { MicrosoftSystemSection } from "./microsoft-system";
import { Group, PageHead, Section } from "./section";
import { UpdateSection } from "./update-section";
import { WebhookSystemSection } from "./webhook-system";

/**
 * Einstellungen → System (spec 8), for admins: the version and
 * updates (I10), the address of the app and
 * the mail server for the notifications by e-mail (D4). The password of the mail server is
 * never shown; the page knows only that one is stored and how it ends.
 */
export function SystemSettingsPage() {
  const { t } = useTranslation();
  const info = useSystemInfo();
  return (
    <div className="flex max-w-140 flex-col gap-6">
      <PageHead title={t("settings.system.title")} hint={t("settings.system.hint")} />
      <FormError message={info.error ? errorMessage(t, info.error) : null} />
      {info.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {info.data ? (
        <>
          <UpdateSection version={info.data.version} />
          <BackupSection />
          <AppSection info={info.data} />
          <MailSection info={info.data} />
          <PushSystemSection info={info.data} />
          <MicrosoftSystemSection info={info.data} />
          <MailInboxSystemSection info={info.data} />
          <WebhookSystemSection />
        </>
      ) : null}
    </div>
  );
}

/**
 * The address under which people open Hakerl, for the links in mails and Teams. One field: it
 * saves when it is left and with Enter (V11). No button.
 */
function AppSection({ info }: { info: SystemInfo }) {
  const { t } = useTranslation();
  const { setApp } = useSystemMutations();
  const saved = useSavedHint();
  const [publicUrl, setPublicUrl] = useState(info.publicUrl ?? "");
  const [tried, setTried] = useState(false);
  const parsed = updateAppSettingsSchema.safeParse({ publicUrl });
  const save = () => {
    // Nothing typed, or what is stored: nothing to save.
    if (publicUrl.trim() === "" || publicUrl.trim() === (info.publicUrl ?? "")) return;
    setTried(true);
    if (!parsed.success) return;
    setApp.mutate(parsed.data, {
      onSuccess: (next) => {
        setPublicUrl(next.publicUrl ?? "");
        saved.flash();
      },
    });
  };
  const error = setApp.error
    ? errorMessage(t, setApp.error)
    : tried && !parsed.success
      ? t("settings.system.app.invalid")
      : undefined;
  return (
    <Section title={t("settings.system.app.title")} hint={t("settings.system.app.hint")}>
      <form
        className="flex flex-col gap-1.5"
        noValidate
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          save();
        }}
      >
        <FormField
          label={t("settings.system.app.label")}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://hakerl.example.at"
          hint={t("settings.system.app.example")}
          error={error}
          value={publicUrl}
          onChange={(event) => {
            setPublicUrl(event.target.value);
            setTried(false);
            if (setApp.error) setApp.reset();
          }}
          onBlur={save}
        />
        <SavedHint shown={saved.shown} />
      </form>
    </Section>
  );
}

/** The mail server: one form, saved as a whole; the test mail goes to the admin's address. */
function MailSection({ info }: { info: SystemInfo }) {
  const { t } = useTranslation();
  const { setMail, removeMail, testMail } = useSystemMutations();
  const saved = useSavedHint();
  const securityId = useId();
  const mail = info.mail;
  const [host, setHost] = useState(mail?.host ?? "");
  const [port, setPort] = useState(String(mail?.port ?? 587));
  const [security, setSecurity] = useState<MailSecurity>(mail?.security ?? "STARTTLS");
  const [user, setUser] = useState(mail?.user ?? "");
  const [password, setPassword] = useState("");
  const [fromName, setFromName] = useState(mail?.fromName ?? "Hakerl");
  const [fromAddress, setFromAddress] = useState(mail?.fromAddress ?? "");
  const [tried, setTried] = useState(false);

  const body = {
    host: host.trim(),
    port: /^\d{1,5}$/.test(port.trim()) ? Number(port.trim()) : Number.NaN,
    security,
    user: user.trim() === "" ? null : user.trim(),
    // Left empty, the stored password stays.
    ...(password === "" ? {} : { password }),
    fromName: fromName.trim(),
    fromAddress: fromAddress.trim(),
  };
  const fieldOk = (field: keyof typeof body) =>
    !updateMailSettingsSchema.shape[field].safeParse(body[field]).success;
  const wrong = (field: keyof typeof body, message: string) =>
    tried && fieldOk(field) ? message : undefined;
  // The stored password goes only to the server it was given for (as the API insists): with
  // another server, port, encryption or user it has to be typed again.
  const targetChanged =
    mail !== null &&
    (body.host !== mail.host ||
      body.port !== mail.port ||
      security !== mail.security ||
      body.user !== mail.user);
  const passwordNeeded =
    mail?.hasPassword === true && body.user !== null && targetChanged && password === "";
  const valid = updateMailSettingsSchema.safeParse(body).success && !passwordNeeded;
  // "Speichern" is locked while nothing differs from what is stored (Gestaltung 2).
  const changed =
    mail === null
      ? host.trim() !== "" || fromAddress.trim() !== "" || user.trim() !== "" || password !== ""
      : body.host !== mail.host ||
        body.port !== mail.port ||
        security !== mail.security ||
        body.user !== mail.user ||
        password !== "" ||
        body.fromName !== mail.fromName ||
        body.fromAddress !== mail.fromAddress;
  const failure = setMail.error ?? removeMail.error;

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid) return;
    setMail.mutate(updateMailSettingsSchema.parse(body), {
      onSuccess: () => {
        setPassword("");
        saved.flash();
      },
    });
  };

  return (
    <Section title={t("settings.system.mail.title")} hint={t("settings.system.mail.hint")}>
      {info.secretConfigured ? null : (
        <p className="flex items-start gap-2 rounded-lg border p-3 font-medium">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span>{t("settings.system.mail.noSecret")}</span>
        </p>
      )}
      {mail ? null : <p className="text-muted-foreground">{t("settings.system.mail.none")}</p>}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-wrap gap-4">
          <FormField
            label={t("settings.system.mail.host")}
            className="min-w-0"
            autoComplete="off"
            spellCheck={false}
            placeholder="mail.example.at"
            error={wrong("host", t("settings.system.mail.invalidHost"))}
            value={host}
            onChange={(event) => {
              setHost(event.target.value);
            }}
          />
          <FormField
            label={t("settings.system.mail.port")}
            className="max-w-28"
            inputMode="numeric"
            error={wrong("port", t("settings.system.mail.invalidPort"))}
            value={port}
            onChange={(event) => {
              setPort(event.target.value);
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <p id={securityId} className="field-label">
            {t("settings.system.mail.security")}
          </p>
          <Segmented
            name="mail-security"
            aria-labelledby={securityId}
            className="self-start"
            value={security}
            onValueChange={(next) => {
              setSecurity(next);
              // The usual port goes along, unless another one was typed.
              if (port === "465" || port === "587") setPort(next === "TLS" ? "465" : "587");
            }}
            options={MAIL_SECURITIES.map((value) => ({ value, label: value }))}
          />
          <p className="text-sm text-muted-foreground">{t("settings.system.mail.securityHint")}</p>
        </div>
        <FormField
          label={t("settings.system.mail.user")}
          hint={t("settings.system.mail.userHint")}
          autoComplete="off"
          spellCheck={false}
          error={wrong("user", t("settings.system.mail.invalidUser"))}
          value={user}
          onChange={(event) => {
            setUser(event.target.value);
          }}
        />
        {/* Only with a user to sign in with, and only where it can be stored sealed. */}
        {user.trim() !== "" && info.secretConfigured ? (
          <FormField
            label={t("settings.system.mail.password")}
            type="password"
            autoComplete="new-password"
            hint={
              mail?.hasPassword
                ? mail.passwordHint
                  ? t("settings.system.mail.passwordStored", { hint: mail.passwordHint })
                  : t("settings.system.mail.passwordStoredShort")
                : t("settings.system.mail.passwordNone")
            }
            error={tried && passwordNeeded ? t("settings.system.mail.passwordAgain") : undefined}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
        ) : null}
        <FormField
          label={t("settings.system.mail.fromName")}
          error={wrong("fromName", t("settings.system.mail.required"))}
          value={fromName}
          onChange={(event) => {
            setFromName(event.target.value);
          }}
        />
        <FormField
          label={t("settings.system.mail.fromAddress")}
          type="email"
          autoComplete="off"
          placeholder="hakerl@example.at"
          error={wrong("fromAddress", t("settings.system.mail.invalidAddress"))}
          value={fromAddress}
          onChange={(event) => {
            setFromAddress(event.target.value);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={setMail.isPending} disabled={!changed}>
            {t("common.save")}
          </Button>
          <SavedHint shown={saved.shown} />
          {mail ? (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {/* Quiet first; the second step, "Wirklich entfernen", is red (Gestaltung 2). */}
              <ConfirmAction
                variant="plain"
                label={t("settings.system.mail.remove")}
                confirmLabel={t("settings.system.mail.removeConfirm")}
                pending={removeMail.isPending}
                onConfirm={() => {
                  removeMail.mutate();
                }}
              >
                {t("settings.system.mail.removeShort")}
              </ConfirmAction>
            </div>
          ) : null}
        </div>
      </form>
      {/* The test uses what is saved, not what is typed. */}
      <div className="flex flex-col gap-1.5">
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={!mail}
            loading={testMail.isPending}
            onClick={() => {
              testMail.mutate();
            }}
          >
            {t("settings.system.test.button")}
          </Button>
        </div>
        <p role="status" className="text-sm">
          {testMail.data ? t("settings.system.test.sent", { to: testMail.data.to }) : ""}
        </p>
        <FormError message={testMail.error ? errorMessage(t, testMail.error) : null} />
      </div>
    </Section>
  );
}

/**
 * Push (D5): one switch for the installation. The first time on, the server makes its keys.
 * The contact for the push services saves when it is left and with Enter. New keys remove
 * every device, after a question.
 */
function PushSystemSection({ info }: { info: SystemInfo }) {
  const { t } = useTranslation();
  const { setPush, renewPushKeys } = useSystemMutations();
  const [asking, setAsking] = useState(false);
  const push = info.push;
  const failure = setPush.error ?? renewPushKeys.error;
  // Without APP_SECRET no keys can be made; keys made before still work.
  const blocked = !info.secretConfigured && push.publicKey === null;
  return (
    <Section title={t("settings.system.push.title")} hint={t("settings.system.push.hint")}>
      {blocked ? (
        <p className="flex items-start gap-2 rounded-lg border p-3 font-medium">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span>{t("settings.system.push.noSecret")}</span>
        </p>
      ) : null}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.system.push.switch")}
          description={
            <span role="status">
              {push.enabled
                ? t("settings.system.push.on", { count: push.devices })
                : t("settings.system.push.off")}
            </span>
          }
          checked={push.enabled}
          disabled={blocked || setPush.isPending}
          onCheckedChange={(next) => {
            setPush.mutate({ enabled: next });
          }}
        />
      </Group>
      {push.publicKey !== null ? (
        <>
          {/* Starts anew with what is stored, e.g. after push was switched on. */}
          <PushContact key={push.subject ?? ""} stored={push.subject} />
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={!info.secretConfigured}
              onClick={() => {
                setAsking(true);
              }}
            >
              {t("settings.system.push.renew")}
            </Button>
          </div>
          <ConfirmDialog
            open={asking}
            onOpenChange={setAsking}
            title={t("settings.system.push.renewTitle")}
            text={t("settings.system.push.renewText", { count: push.devices })}
            confirmLabel={t("settings.system.push.renewConfirm")}
            pending={renewPushKeys.isPending}
            onConfirm={() => {
              renewPushKeys.mutate(undefined, {
                onSettled: () => {
                  setAsking(false);
                },
              });
            }}
          />
        </>
      ) : null}
    </Section>
  );
}

/** The contact for the push services: one field, saved when it is left and with Enter. */
function PushContact({ stored }: { stored: string | null }) {
  const { t } = useTranslation();
  const { setPush } = useSystemMutations();
  const saved = useSavedHint();
  const [subject, setSubject] = useState(stored ?? "");
  const [tried, setTried] = useState(false);
  const parsed = updatePushSettingsSchema.safeParse({ subject });
  const save = () => {
    if (subject.trim() === "" || subject.trim() === (stored ?? "")) return;
    setTried(true);
    if (!parsed.success) return;
    setPush.mutate(parsed.data, { onSuccess: saved.flash });
  };
  return (
    <form
      className="flex flex-col gap-1.5"
      noValidate
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        save();
      }}
    >
      <FormField
        label={t("settings.system.push.subject")}
        autoComplete="off"
        spellCheck={false}
        hint={t("settings.system.push.subjectHint")}
        error={tried && !parsed.success ? t("settings.system.push.subjectInvalid") : undefined}
        value={subject}
        onChange={(event) => {
          setSubject(event.target.value);
          setTried(false);
        }}
        onBlur={save}
      />
      <SavedHint shown={saved.shown} />
    </form>
  );
}
