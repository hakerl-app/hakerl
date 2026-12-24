import { isThemeBackground, isThemeBlur } from "@hakerl/shared";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Outlet, useLocation } from "react-router";

import { useTheme } from "@/theme/theme-context";

import { showLanguage } from "@/i18n";
import { chosenLanguage, forgetChosenLanguage } from "@/i18n/device-language";

import { useCurrentUser, useUpdateProfile } from "./auth";
import { useTwoFactorStatus } from "./two-factor";
import { UserContext } from "./user-context";

/**
 * Gate in front of the app: signed-out visitors go to the sign-in page, users with a temporary
 * password to the password change, and users who still have to set up a mandatory second
 * factor to that setup. Also applies the appearance stored in the user's account.
 */
export function RequireAuth() {
  const { t } = useTranslation();
  const location = useLocation();
  const me = useCurrentUser();
  // Asked once somebody is signed in: where a second factor is mandatory and missing, the
  // app stays closed until it is set up (I4).
  const twoFactor = useTwoFactorStatus(Boolean(me.data) && !me.data?.mustChangePassword);
  const { theme, setTheme } = useTheme();

  const serverTemplate = me.data?.theme.template;
  const serverMode = me.data?.theme.mode;
  const serverBackground = me.data?.theme.background;
  const serverBlur = me.data?.theme.blur;
  useEffect(() => {
    // The account is the source of truth; the browser copy only avoids a flash on the next load.
    if (
      serverTemplate !== undefined &&
      serverMode !== undefined &&
      isThemeBackground(serverBackground) &&
      isThemeBlur(serverBlur) &&
      (serverTemplate !== theme.template ||
        serverMode !== theme.mode ||
        serverBackground !== theme.background ||
        serverBlur !== theme.blur) &&
      (serverMode === "system" || serverMode === "light" || serverMode === "dark")
    ) {
      setTheme({
        template: serverTemplate,
        mode: serverMode,
        background: serverBackground,
        blur: serverBlur,
      });
    }
    // Only react to what the server reports, not to local changes that are still being saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverTemplate, serverMode, serverBackground, serverBlur]);

  // The language of the account (J8), like the appearance. One that was chosen on the sign-in
  // page wins and goes into the account, once a temporary password is replaced.
  const { mutate: updateProfile } = useUpdateProfile();
  const serverLanguage = me.data?.language;
  const mustChangePassword = me.data?.mustChangePassword;
  useEffect(() => {
    if (serverLanguage === undefined) return;
    const chosen = chosenLanguage();
    if (chosen === null) {
      showLanguage(serverLanguage);
      return;
    }
    if (mustChangePassword) return;
    forgetChosenLanguage();
    showLanguage(chosen);
    if (chosen !== serverLanguage) updateProfile({ language: chosen });
  }, [serverLanguage, mustChangePassword, updateProfile]);

  if (me.data === undefined) {
    // First load: either still waiting or the server did not answer.
    return me.isError ? (
      <div role="alert" className="flex min-h-dvh items-center justify-center p-4 text-center">
        {t("errors.network")}
      </div>
    ) : (
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center text-muted-foreground"
      >
        {t("app.loading")}
      </div>
    );
  }
  if (me.data === null) {
    return (
      <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
    );
  }
  if (me.data.mustChangePassword) {
    // Back to the page asked for afterwards, e.g. a share waiting on /share (H3).
    return (
      <Navigate
        to="/change-password"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  if (twoFactor.isPending) {
    return (
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center text-muted-foreground"
      >
        {t("app.loading")}
      </div>
    );
  }
  if (twoFactor.data?.required && !twoFactor.data.enabled) {
    return (
      <Navigate
        to="/two-factor-setup"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  return (
    <UserContext value={me.data}>
      <Outlet />
    </UserContext>
  );
}
