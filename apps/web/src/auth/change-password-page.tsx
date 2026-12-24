import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router";

import { Button } from "@/components/ui/button";

import { useCurrentUser, useLogout } from "./auth";
import { AuthPage } from "./auth-page";
import { ChangePasswordForm } from "./change-password-form";
import { heldSignInPassword } from "./sign-in-password";
import { targetPath } from "./target-path";

/** Shown after signing in with a temporary password: nothing else works until it is replaced. */
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const me = useCurrentUser();
  const logout = useLogout();

  useEffect(() => {
    document.title = `${t("auth.changePassword.title")} – ${t("app.name")}`;
  }, [t]);

  if (me.data === null) return <Navigate to="/login" replace />;
  if (me.data && !me.data.mustChangePassword) {
    return <Navigate to={targetPath(location.state)} replace />;
  }

  return (
    <AuthPage title={t("auth.changePassword.title")} intro={t("auth.changePassword.intro")}>
      {/*
        Right after the sign-in the temporary password is still known: it is not asked for a
        second time (V14). After a reload it is gone, and the field is there.
      */}
      <ChangePasswordForm
        currentLabel={t("auth.temporaryPassword")}
        knownCurrent={(me.data && heldSignInPassword(me.data.email)) ?? undefined}
      />
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          logout.mutate();
        }}
      >
        {t("auth.logout")}
      </Button>
    </AuthPage>
  );
}
