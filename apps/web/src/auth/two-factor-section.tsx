import { type SyntheticEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Badge, Section } from "@/routes/settings/section";

import { errorMessage } from "./error-message";
import { useRefreshTwoFactorStatus, useTwoFactorMutations, useTwoFactorStatus } from "./two-factor";
import { RecoveryCodesView, TwoFactorSetup } from "./two-factor-setup";

/** What the section shows below its status: nothing, or one of the things one can do. */
type Mode = "idle" | "setup" | "codes" | "disable";

/**
 * Einstellungen → Sicherheit, "Zwei-Faktor-Anmeldung" (I4): set it up, move it to another
 * device, get new recovery codes, and switch it off where it is voluntary. Every change of a
 * second factor that is in use asks for the password again.
 */
export function TwoFactorSection() {
  const { t } = useTranslation();
  const status = useTwoFactorStatus();
  const refresh = useRefreshTwoFactorStatus();
  const { disable, recoveryCodes } = useTwoFactorMutations();
  const [mode, setMode] = useState<Mode>("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // The focus goes back to the button that opened what has just closed.
  const buttons = useRef<Partial<Record<Exclude<Mode, "idle">, HTMLButtonElement | null>>>({});
  const focusBack = useRef<Exclude<Mode, "idle"> | null>(null);
  useEffect(() => {
    const wanted = focusBack.current;
    if (wanted === null || mode !== "idle") return;
    focusBack.current = null;
    // After switching off, "Abschalten" is gone: then the button that is there instead.
    (buttons.current[wanted] ?? buttons.current.setup)?.focus();
  });
  const close = () => {
    if (mode !== "idle") focusBack.current = mode;
    setMode("idle");
    setPassword("");
    setCode("");
    disable.reset();
    recoveryCodes.reset();
  };
  const open = (next: Exclude<Mode, "idle">) => {
    setMode(next);
  };
  const data = status.data;

  return (
    <Section title={t("settings.twoFactor.title")} hint={t("settings.twoFactor.hint")}>
      <FormError message={status.error ? errorMessage(t, status.error) : null} />
      {status.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {data ? (
        <>
          <p className="flex flex-wrap items-center gap-2">
            {data.enabled ? (
              <>
                <Badge tone="accent">{t("settings.twoFactor.on")}</Badge>
                {t("settings.twoFactor.codesLeft", { count: data.recoveryCodesLeft })}
              </>
            ) : (
              <>
                <Badge>{t("settings.twoFactor.off")}</Badge>
                {t(data.available ? "settings.twoFactor.offHint" : "twoFactor.unavailable")}
              </>
            )}
          </p>
          {data.required ? (
            <p className="text-sm text-muted-foreground">{t("settings.twoFactor.required")}</p>
          ) : null}
          {mode === "idle" && data.available ? (
            <div className="flex flex-wrap gap-2">
              {data.enabled ? (
                <>
                  <Button
                    ref={(node) => {
                      buttons.current.codes = node;
                    }}
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      open("codes");
                    }}
                  >
                    {t("settings.twoFactor.newCodes")}
                  </Button>
                  <Button
                    ref={(node) => {
                      buttons.current.setup = node;
                    }}
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      open("setup");
                    }}
                  >
                    {t("settings.twoFactor.move")}
                  </Button>
                  {data.required ? null : (
                    <Button
                      ref={(node) => {
                        buttons.current.disable = node;
                      }}
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        open("disable");
                      }}
                    >
                      {t("settings.twoFactor.disable")}
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  ref={(node) => {
                    buttons.current.setup = node;
                  }}
                  type="button"
                  onClick={() => {
                    open("setup");
                  }}
                >
                  {t("settings.twoFactor.setUp")}
                </Button>
              )}
            </div>
          ) : null}
          {mode === "setup" ? (
            <div className="rounded-lg border bg-card p-3">
              <TwoFactorSetup
                needsPassword={data.enabled}
                onCancel={close}
                // The status above says "An" as soon as the second factor counts, also
                // while the codes are still shown below it (V16).
                onEnabled={() => {
                  void refresh();
                }}
                onDone={() => {
                  void refresh();
                  close();
                }}
              />
            </div>
          ) : null}
          {mode === "codes" ? (
            <div className="rounded-lg border bg-card p-3">
              {recoveryCodes.data ? (
                <RecoveryCodesView codes={recoveryCodes.data.recoveryCodes} onDone={close} />
              ) : (
                <form
                  className="flex max-w-sm flex-col gap-3"
                  noValidate
                  onSubmit={(event: SyntheticEvent) => {
                    event.preventDefault();
                    if (password) recoveryCodes.mutate(password);
                  }}
                >
                  <FormError
                    message={recoveryCodes.error ? errorMessage(t, recoveryCodes.error) : null}
                  />
                  <FormField
                    label={t("auth.currentPassword")}
                    type="password"
                    autoComplete="current-password"
                    hint={t("settings.twoFactor.newCodesHint")}
                    // The form opened on request: the first field takes the focus.
                    // eslint-disable-next-line jsx-a11y/no-autofocus
                    autoFocus
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={recoveryCodes.isPending || !password}>
                      {t("settings.twoFactor.newCodes")}
                    </Button>
                    <Button type="button" variant="secondary" onClick={close}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
          {mode === "disable" ? (
            <form
              className="flex max-w-sm flex-col gap-3 rounded-lg border bg-card p-3"
              noValidate
              onSubmit={(event: SyntheticEvent) => {
                event.preventDefault();
                if (!password || code.trim().length < 6) return;
                disable.mutate({ password, code: code.trim() }, { onSuccess: close });
              }}
            >
              <FormError message={disable.error ? errorMessage(t, disable.error) : null} />
              <FormField
                label={t("auth.currentPassword")}
                type="password"
                autoComplete="current-password"
                // The form opened on request: the first field takes the focus.
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
              <FormField
                label={t("twoFactor.code")}
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={20}
                hint={t("twoFactor.login.hint")}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  disabled={disable.isPending || !password || code.trim().length < 6}
                >
                  {t("settings.twoFactor.disable")}
                </Button>
                <Button type="button" variant="secondary" onClick={close}>
                  {t("common.cancel")}
                </Button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}
