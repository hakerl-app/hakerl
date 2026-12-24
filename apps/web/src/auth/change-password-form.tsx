import { MIN_PASSWORD_LENGTH } from "@hakerl/shared";
import { type SyntheticEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";

import { useChangePassword } from "./auth";
import { errorMessage } from "./error-message";
import { forgetSignInPassword } from "./sign-in-password";

interface ChangePasswordFormProps {
  /** Label of the first field: "current" or "temporary" password. */
  currentLabel: string;
  /**
   * The current password, when the page still knows it from the sign-in a moment ago (V14):
   * the first field is left out then. If the server does not take it, the field appears.
   */
  knownCurrent?: string | undefined;
  onChanged?: () => void;
  /**
   * In the settings the button is as wide as its words (V2). On the page of the sign-in it is
   * as wide as the form, like every button there.
   */
  narrowButton?: boolean;
}

/** Current password, new password twice. Used for the forced change and in the profile. */
export function ChangePasswordForm({
  currentLabel,
  knownCurrent,
  onChanged,
  narrowButton = false,
}: ChangePasswordFormProps) {
  const { t } = useTranslation();
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [submitted, setSubmitted] = useState(false);
  // Whether the current password is asked for: not while the page knows it.
  const [asks, setAsks] = useState(knownCurrent === undefined);
  const currentPassword = asks ? current : (knownCurrent ?? "");

  const tooShort = next.length < MIN_PASSWORD_LENGTH;
  const mismatch = next !== repeat;

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!currentPassword || tooShort || mismatch) return;
    change.mutate(
      { currentPassword, newPassword: next },
      {
        // The password the page remembered was not taken: from here on it is asked for.
        onError: () => {
          if (!asks) {
            forgetSignInPassword();
            setAsks(true);
          }
        },
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setRepeat("");
          setSubmitted(false);
          onChanged?.();
        },
      },
    );
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <FormError message={change.error ? errorMessage(t, change.error) : null} />
      {asks ? (
        <FormField
          label={currentLabel}
          type="password"
          name="current-password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(event) => {
            setCurrent(event.target.value);
          }}
        />
      ) : null}
      <FormField
        label={t("auth.newPassword")}
        type="password"
        name="new-password"
        autoComplete="new-password"
        required
        hint={t("auth.passwordRule", { count: MIN_PASSWORD_LENGTH })}
        error={
          submitted && tooShort
            ? t("auth.passwordTooShort", { count: MIN_PASSWORD_LENGTH })
            : undefined
        }
        value={next}
        onChange={(event) => {
          setNext(event.target.value);
        }}
      />
      <FormField
        label={t("auth.repeatPassword")}
        type="password"
        name="repeat-password"
        autoComplete="new-password"
        required
        error={submitted && !tooShort && mismatch ? t("auth.passwordMismatch") : undefined}
        value={repeat}
        onChange={(event) => {
          setRepeat(event.target.value);
        }}
      />
      <Button
        type="submit"
        className={narrowButton ? "self-start" : undefined}
        disabled={change.isPending}
      >
        {t("auth.changePassword.submit")}
      </Button>
      <p role="status" className="text-muted-foreground">
        {change.isSuccess ? t("auth.changePassword.done") : ""}
      </p>
    </form>
  );
}
