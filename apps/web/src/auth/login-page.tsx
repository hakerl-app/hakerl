import { ScanFaceIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router";

import { ApiRequestError } from "@/api/client";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFieldErrors } from "@/lib/use-field-errors";

import { useCurrentUser, useLogin } from "./auth";
import { AuthPage } from "./auth-page";
import { errorMessage } from "./error-message";
import {
  microsoftErrorMessage,
  microsoftOutcomeOf,
  microsoftStartUrl,
  useAuthOptions,
} from "./microsoft";
import { MicrosoftMark } from "./microsoft-mark";
import { forgetSignInPassword } from "./sign-in-password";
import { passkeyUsedHere } from "./passkey-memory";
import { wayHere } from "./passkey-way";
import { passkeyError, passkeysWorkHere, useSignInWithPasskey } from "./passkeys";
import { targetPath } from "./target-path";
import { useSecondFactor } from "./two-factor";

export function LoginPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const me = useCurrentUser();
  const login = useLogin();
  const second = useSecondFactor();
  const options = useAuthOptions();
  const passkey = useSignInWithPasskey();
  const way = wayHere();
  // Back from Microsoft (F2): the server names the outcome and the page to open afterwards.
  const microsoft = microsoftOutcomeOf(params.get("microsoft"));
  const target = targetPath({ from: params.get("from") ?? targetPath(location.state) });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const codeField = useRef<HTMLInputElement>(null);
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"email" | "password" | "code">();
  // The password was right and a second factor is asked for (I4).
  const passwordAccepted = login.data !== undefined && "next" in login.data;
  // Microsoft knew the person, and the second factor is asked for now.
  const viaMicrosoft = !passwordAccepted && microsoft === "second-factor";
  const awaitingCode = passwordAccepted || viaMicrosoft;
  useEffect(() => {
    if (awaitingCode) codeField.current?.focus();
  }, [awaitingCode]);

  useEffect(() => {
    document.title = `${t("auth.login.title")} – ${t("app.name")}`;
  }, [t]);

  if (me.data) {
    return <Navigate to={target} replace />;
  }

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    const complete = check({
      email: !email.trim() && t("validation.email"),
      password: !password && t("validation.password"),
    });
    if (complete) {
      passkey.reset();
      login.mutate({ email, password });
    }
  };

  if (awaitingCode) {
    const startAgain = () => {
      forgetSignInPassword();
      setCode("");
      setPassword("");
      second.reset();
      login.reset();
      // The note of Microsoft is done with; the page to open afterwards stays.
      if (viaMicrosoft) void navigate("/login", { replace: true, state: { from: target } });
    };
    // A sign-in with Microsoft starts again at Microsoft, not with the password.
    const expired =
      viaMicrosoft &&
      second.error instanceof ApiRequestError &&
      second.error.code === "LOGIN_EXPIRED";
    return (
      <AuthPage
        title={t("twoFactor.login.title")}
        intro={t(viaMicrosoft ? "microsoft.login.secondIntro" : "twoFactor.login.intro")}
      >
        <form
          ref={form}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event: SyntheticEvent) => {
            event.preventDefault();
            if (check({ code: code.trim().length < 6 && t("validation.code") })) {
              second.mutate(code.trim());
            }
          }}
        >
          <FormError
            message={
              expired
                ? t("microsoft.error.expired")
                : second.error
                  ? errorMessage(t, second.error)
                  : null
            }
          />
          <FormField
            ref={codeField}
            label={t("twoFactor.code")}
            name="code"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={20}
            hint={t("twoFactor.login.hint")}
            error={errors.code}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              clear("code");
            }}
          />
          <Button type="submit" loading={second.isPending}>
            {t("auth.login.submit")}
          </Button>
          <Button type="button" variant="secondary" onClick={startAgain}>
            {t("twoFactor.login.back")}
          </Button>
        </form>
      </AuthPage>
    );
  }

  const microsoftError =
    microsoft !== null && microsoft !== "second-factor"
      ? microsoftErrorMessage(t, microsoft)
      : null;
  const withPasskey = passkeysWorkHere(options.data?.passkeyOrigin);
  // Who has used a passkey in this browser finds that way first, and the fields below it.
  const passkeyFirst = withPasskey && passkeyUsedHere();
  const passkeyButton = withPasskey ? (
    <Button
      type="button"
      variant={passkeyFirst ? "primary" : "secondary"}
      loading={passkey.isPending}
      onClick={() => {
        login.reset();
        passkey.mutate();
      }}
    >
      <ScanFaceIcon aria-hidden="true" />
      {way === "passkey"
        ? t("passkeys.signIn")
        : t("passkeys.signInWith", { way: t(`passkeys.way.${way}`) })}
    </Button>
  ) : null;
  const or = (
    <div aria-hidden="true" className="flex items-center gap-3 text-sm text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {t("microsoft.login.or")}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
  const problem = login.error
    ? errorMessage(t, login.error)
    : passkey.error
      ? passkeyError(t, passkey.error)
      : microsoftError;
  return (
    <AuthPage title={t("auth.login.title")}>
      <div className="flex flex-col gap-4">
        <FormError message={problem} />
        {passkeyFirst ? (
          <>
            {passkeyButton}
            {or}
          </>
        ) : null}
        <form ref={form} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <FormField
            label={t("auth.email")}
            type="email"
            name="email"
            autoComplete="username"
            required
            error={errors.email}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              clear("email");
            }}
          />
          <FormField
            label={t("auth.password")}
            type="password"
            name="password"
            autoComplete="current-password"
            required
            error={errors.password}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              clear("password");
            }}
          />
          <Button
            type="submit"
            variant={passkeyFirst ? "secondary" : "primary"}
            loading={login.isPending}
          >
            {t("auth.login.submit")}
          </Button>
        </form>
        {options.data?.microsoft || (withPasskey && !passkeyFirst) ? or : null}
        {passkeyFirst ? null : passkeyButton}
        {options.data?.microsoft ? (
          <Button asChild variant="secondary">
            <a href={microsoftStartUrl(target)}>
              <MicrosoftMark />
              {t("microsoft.login.button")}
            </a>
          </Button>
        ) : null}
      </div>
    </AuthPage>
  );
}
