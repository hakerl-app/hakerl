import {
  type MicrosoftLoginInfo,
  type SystemInfo,
  updateMicrosoftLoginSchema,
} from "@hakerl/shared";
import { TriangleAlertIcon } from "lucide-react";
import { type SyntheticEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useMicrosoftSettings } from "@/auth/microsoft";
import { CheckLine } from "@/components/check-line";
import { ConfirmAction } from "@/components/confirm-action";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/switch";
import { useSavedHint } from "@/lib/use-saved-hint";

import { Group, GroupRow, Section } from "./section";

/**
 * Einstellungen → System, "Anmeldung mit Microsoft" (F2): the app registered in Entra ID
 * (directory, application, client secret) and the switch for the login page. The secret is
 * never shown again; the page knows only that one is stored and how it ends.
 */
export function MicrosoftSystemSection({ info }: { info: SystemInfo }) {
  const { t } = useTranslation();
  const { settings, save, remove, check } = useMicrosoftSettings();
  // Lives here: the form below starts anew once other ids are stored.
  const saved = useSavedHint();
  const failure = settings.error ?? save.error ?? remove.error;
  return (
    <Section
      title={t("settings.system.microsoft.title")}
      hint={t("settings.system.microsoft.hint")}
    >
      {info.secretConfigured ? null : (
        <p className="flex items-start gap-2 rounded-lg border p-3 font-medium">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span>{t("settings.system.microsoft.noSecret")}</span>
        </p>
      )}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {settings.data ? (
        // A new form once something else is stored (e.g. after "Entfernen").
        <MicrosoftForm
          key={`${settings.data.tenantId ?? ""}/${settings.data.clientId ?? ""}`}
          stored={settings.data}
          canStoreSecret={info.secretConfigured}
          save={save}
          remove={remove}
          check={check}
          saved={saved}
        />
      ) : null}
    </Section>
  );
}

function MicrosoftForm({
  stored,
  canStoreSecret,
  save,
  remove,
  check,
  saved,
}: {
  stored: MicrosoftLoginInfo;
  canStoreSecret: boolean;
  save: ReturnType<typeof useMicrosoftSettings>["save"];
  remove: ReturnType<typeof useMicrosoftSettings>["remove"];
  check: ReturnType<typeof useMicrosoftSettings>["check"];
  saved: ReturnType<typeof useSavedHint>;
}) {
  const { t } = useTranslation();
  const [tenantId, setTenantId] = useState(stored.tenantId ?? "");
  const [clientId, setClientId] = useState(stored.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [tried, setTried] = useState(false);

  const body = {
    enabled: stored.enabled,
    tenantId: tenantId.trim(),
    clientId: clientId.trim(),
    ...(secret.trim() === "" ? {} : { clientSecret: secret.trim() }),
  };
  const wrong = (field: "tenantId" | "clientId") =>
    tried && !updateMicrosoftLoginSchema.shape[field].safeParse(body[field]).success
      ? t("settings.system.microsoft.invalidId")
      : undefined;
  const sameIds =
    body.tenantId.toLowerCase() === (stored.tenantId ?? "") &&
    body.clientId.toLowerCase() === (stored.clientId ?? "");
  // The stored secret belongs to the app it was given for (as the API insists).
  const secretNeeded = secret.trim() === "" && (!stored.hasSecret || !sameIds);
  const valid = updateMicrosoftLoginSchema.safeParse(body).success && !secretNeeded;
  const changed = !sameIds || secret.trim() !== "";
  // The switch needs a complete set-up and the address of the app (for the way back).
  const complete = stored.tenantId !== null && stored.clientId !== null && stored.hasSecret;
  const switchable = complete && (stored.redirectUri !== null || stored.enabled);

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid) return;
    save.mutate(updateMicrosoftLoginSchema.parse(body), {
      onSuccess: () => {
        setSecret("");
        setTried(false);
        saved.flash();
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.system.microsoft.allow")}
          description={
            switchable
              ? t("settings.system.microsoft.allowHint")
              : complete
                ? t("settings.system.microsoft.needsAddress")
                : t("settings.system.microsoft.setUpFirst")
          }
          checked={stored.enabled}
          disabled={!switchable}
          busy={save.isPending}
          onCheckedChange={(next) => {
            if (stored.tenantId === null || stored.clientId === null) return;
            save.mutate({ enabled: next, tenantId: stored.tenantId, clientId: stored.clientId });
          }}
        />
        <GroupRow className="flex-col items-stretch gap-1.5">
          <p className="font-medium">{t("settings.system.microsoft.redirect")}</p>
          {stored.redirectUri ? (
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 font-mono text-sm break-all">
                {stored.redirectUri}
              </code>
              <CopyButton
                value={stored.redirectUri}
                what={t("settings.system.microsoft.redirectWhat")}
              />
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {stored.redirectUri
              ? t("settings.system.microsoft.redirectHint")
              : t("settings.system.microsoft.redirectMissing")}
          </p>
        </GroupRow>
      </Group>
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <FormField
          label={t("settings.system.microsoft.tenant")}
          hint={t("settings.system.microsoft.tenantHint")}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          placeholder="00000000-0000-0000-0000-000000000000"
          error={wrong("tenantId")}
          value={tenantId}
          onChange={(event) => {
            setTenantId(event.target.value);
          }}
        />
        <FormField
          label={t("settings.system.microsoft.client")}
          hint={t("settings.system.microsoft.clientHint")}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          placeholder="00000000-0000-0000-0000-000000000000"
          error={wrong("clientId")}
          value={clientId}
          onChange={(event) => {
            setClientId(event.target.value);
          }}
        />
        {canStoreSecret ? (
          <FormField
            label={t("settings.system.microsoft.secret")}
            type="password"
            autoComplete="new-password"
            hint={
              stored.hasSecret
                ? stored.secretHint
                  ? t("settings.system.microsoft.secretStored", { hint: stored.secretHint })
                  : t("settings.system.microsoft.secretStoredShort")
                : t("settings.system.microsoft.secretNone")
            }
            error={
              tried && secretNeeded
                ? t(
                    stored.hasSecret
                      ? "settings.system.microsoft.secretAgain"
                      : "settings.system.microsoft.secretRequired",
                  )
                : undefined
            }
            value={secret}
            onChange={(event) => {
              setSecret(event.target.value);
            }}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={save.isPending} disabled={!changed || !canStoreSecret}>
            {t("common.save")}
          </Button>
          <SavedHint shown={saved.shown} />
          {/* The stored settings are checked: what is typed has to be saved first (I12). */}
          {complete ? (
            <Button
              type="button"
              variant="secondary"
              loading={check.isPending}
              disabled={changed}
              onClick={() => {
                check.mutate();
              }}
            >
              {t("settings.system.microsoft.check.button")}
            </Button>
          ) : null}
          {stored.tenantId !== null ? (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              <ConfirmAction
                variant="plain"
                label={t("settings.system.microsoft.remove")}
                confirmLabel={t("settings.system.microsoft.removeConfirm")}
                pending={remove.isPending}
                onConfirm={() => {
                  remove.mutate();
                }}
              >
                {t("settings.system.microsoft.removeShort")}
              </ConfirmAction>
            </div>
          ) : null}
        </div>
        <div role="status">
          {check.data ? (
            <CheckLine ok={check.data.state === "OK"}>
              {t(`settings.system.microsoft.check.${check.data.state}`)}
              {check.data.code ? ` (${check.data.code})` : null}
            </CheckLine>
          ) : null}
        </div>
        <FormError message={check.error ? errorMessage(t, check.error) : null} />
      </form>
    </div>
  );
}
