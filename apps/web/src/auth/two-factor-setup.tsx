import type { TFunction } from "i18next";
import { DownloadIcon, SmartphoneIcon } from "lucide-react";
import { type ReactNode, type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { saveText } from "@/lib/save-text";

import { errorMessage } from "./error-message";
import { QrCode } from "./qr-code";
import { useTwoFactorMutations } from "./two-factor";

/** The secret in groups of four, as it is easier to type. */
const grouped = (secret: string) => secret.replaceAll(/(.{4})(?=.)/g, "$1 ");

interface SetupProps {
  /** Replacing a second factor that is in use needs the password first. */
  needsPassword: boolean;
  /** Called when the user has seen the recovery codes and goes on. */
  onDone: () => void;
  /** Leaves the setup without changing anything; absent where the setup is mandatory. */
  onCancel?: () => void;
  /**
   * Called the moment the first code was right: the second factor counts from here on, while
   * the recovery codes are still shown. For a place that shows the status next to the codes.
   */
  onEnabled?: () => void;
  /** On the page of the sign-in every button is as wide as the form. */
  wideButtons?: boolean;
}

/**
 * Sets up the two-factor sign-in (I4) in three steps: the secret for the authenticator app
 * (as a QR code and as text), a first code that proves it, and the recovery codes, shown
 * once. Nothing counts before the first code was right.
 */
export function TwoFactorSetup({
  needsPassword,
  onDone,
  onCancel,
  onEnabled,
  wideButtons = false,
}: SetupProps) {
  const { t } = useTranslation();
  const { setup, enable } = useTwoFactorMutations();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const codeField = useRef<HTMLInputElement>(null);
  const steps = useRef<HTMLOListElement>(null);
  const secretId = useId();
  const started = useRef(false);
  const begin = setup.mutate;
  useEffect(() => {
    // Without a password to ask for, the secret is fetched right away, once.
    if (needsPassword || started.current) return;
    started.current = true;
    begin(undefined);
  }, [needsPassword, begin]);
  const secret = setup.data;
  useEffect(() => {
    if (!secret) return;
    // With a keyboard on to the code. On a phone that would jump past the steps before it.
    if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) {
      steps.current?.focus({ preventScroll: true });
    } else {
      codeField.current?.focus();
    }
  }, [secret]);

  if (enable.data) {
    return (
      <RecoveryCodesView
        codes={enable.data.recoveryCodes}
        onDone={onDone}
        wideButtons={wideButtons}
      />
    );
  }
  if (!secret) {
    if (!needsPassword) {
      return setup.error ? (
        <div className="flex flex-col gap-3">
          <FormError message={errorMessage(t, setup.error)} />
          {onCancel ? (
            <div>
              <Button type="button" variant="secondary" onClick={onCancel}>
                {t("common.close")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p role="status">{t("common.loading")}</p>
      );
    }
    return (
      <form
        className="flex max-w-sm flex-col gap-3"
        noValidate
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          if (password) setup.mutate(password);
        }}
      >
        <FormError message={setup.error ? errorMessage(t, setup.error) : null} />
        <FormField
          label={t("auth.currentPassword")}
          type="password"
          autoComplete="current-password"
          hint={t("twoFactor.passwordHint")}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={setup.isPending || !password}>
            {t("twoFactor.next")}
          </Button>
          {onCancel ? (
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t("common.cancel")}
            </Button>
          ) : null}
        </div>
      </form>
    );
  }
  return (
    <form
      className="flex max-w-md flex-col gap-5"
      noValidate
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        if (code.trim()) enable.mutate(code.trim(), onEnabled ? { onSuccess: onEnabled } : {});
      }}
    >
      <ol ref={steps} tabIndex={-1} className="flex flex-col gap-5 outline-none">
        <Step number={1} text={t("twoFactor.stepApp")} />
        <Step number={2} text={t("twoFactor.stepScan")}>
          {/* A phone cannot scan its own display: there the app opens with one tap. */}
          <Button asChild variant="secondary" className="hidden pointer-coarse:flex">
            <a href={secret.uri}>
              <SmartphoneIcon aria-hidden="true" />
              {t("twoFactor.openApp")}
            </a>
          </Button>
          <div className="flex justify-center rounded-lg border bg-white p-2">
            <QrCode value={secret.uri} label={t("twoFactor.qrLabel")} />
          </div>
          {/* As text too: for typing it in, and for whoever cannot use the picture. */}
          <div className="flex flex-col gap-1.5">
            <span id={secretId} className="text-sm text-muted-foreground">
              {t("twoFactor.secretLabel")}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <code
                aria-labelledby={secretId}
                className="min-w-0 flex-1 basis-52 rounded-md bg-well px-3 py-2 font-mono text-sm select-all"
              >
                {grouped(secret.secret)}
              </code>
              <CopyButton value={secret.secret} what={t("twoFactor.copySecret")} />
            </div>
          </div>
        </Step>
        <Step number={3} text={t("twoFactor.stepCode")}>
          <FormError message={enable.error ? errorMessage(t, enable.error) : null} />
          <FormField
            ref={codeField}
            label={t("twoFactor.code")}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
        </Step>
      </ol>
      <div className={wideButtons ? actionsWide : actions}>
        <Button type="submit" disabled={enable.isPending || code.trim().length < 6}>
          {t("twoFactor.enable")}
        </Button>
        {onCancel ? (
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** One step: its number in a circle beside what to do, and what belongs to it below. */
function Step({ number, text, children }: { number: number; text: string; children?: ReactNode }) {
  return (
    // The number is written out: without markers a list loses it for screen readers, too.
    <li className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">
          {number}
        </span>
        <p className="min-w-0 flex-1 pt-0.5">{text}</p>
      </div>
      {children}
    </li>
  );
}

/** The buttons at the end: side by side, on a phone one below the other and as wide as it. */
const actions = "flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch";
const actionsWide = "flex flex-col gap-2";

/** The recovery codes, shown once: to save, copy or write down before going on. */
export function RecoveryCodesView({
  codes,
  onDone,
  wideButtons = false,
}: {
  codes: readonly string[];
  onDone: () => void;
  wideButtons?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    // The view replaces the form that was just sent: the focus goes to what is new.
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={headingId} className="flex max-w-md flex-col gap-4">
      <h3 ref={heading} id={headingId} tabIndex={-1} className="outline-none">
        {t("twoFactor.codesTitle")}
      </h3>
      <p>{t("twoFactor.codesHint")}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border bg-well p-4 text-center font-mono">
        {codes.map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            saveText(t("twoFactor.codesFile"), codesFile(t, codes, i18n.language)).then(
              () => {
                setFailed(false);
              },
              () => {
                setFailed(true);
              },
            );
          }}
        >
          <DownloadIcon aria-hidden="true" />
          {t("twoFactor.downloadCodes")}
        </Button>
        <CopyButton value={codes.join("\n")} what={t("twoFactor.copyCodes")} />
      </div>
      {failed ? (
        <p role="alert" className="text-sm">
          {t("twoFactor.downloadFailed")}
        </p>
      ) : null}
      <div className={wideButtons ? actionsWide : actions}>
        <Button type="button" onClick={onDone}>
          {t("twoFactor.codesDone")}
        </Button>
      </div>
    </section>
  );
}

/**
 * The file with the codes. It says what they are for, but not whose they are nor where Hakerl
 * runs: who finds it alone has nothing to use them on.
 */
function codesFile(t: TFunction, codes: readonly string[], language: string): string {
  const date = new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(new Date());
  return [
    t("twoFactor.codesFileTitle"),
    t("twoFactor.codesFileDate", { date }),
    "",
    ...codes,
    "",
    t("twoFactor.codesFileHint"),
    "",
  ].join("\n");
}
