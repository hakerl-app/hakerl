import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router";

import { Button } from "@/components/ui/button";
import { useCurrentUser, useLogout } from "./auth";
import { AuthPage } from "./auth-page";
import { targetPath } from "./target-path";
import { useRefreshTwoFactorStatus, useTwoFactorStatus } from "./two-factor";
import { TwoFactorSetup } from "./two-factor-setup";

/**
 * Shown after signing in where the two-factor sign-in is mandatory and the user has none
 * yet (I4): nothing else works until it is set up. The API refuses everything else as well.
 */
export function TwoFactorSetupPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const refresh = useRefreshTwoFactorStatus();
  const me = useCurrentUser();
  const status = useTwoFactorStatus(Boolean(me.data));
  const logout = useLogout();
  // The second factor counts: only the recovery codes are left to save.
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    document.title = `${t("twoFactor.forced.title")} – ${t("app.name")}`;
  }, [t]);

  if (me.data === null) return <Navigate to="/login" replace />;
  if (me.data?.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (status.data && !(status.data.required && !status.data.enabled)) {
    // On to the page the user wanted before the setup stood in the way.
    return <Navigate to={targetPath(location.state)} replace />;
  }

  return (
    <AuthPage
      wide
      title={t("twoFactor.forced.title")}
      intro={enabled ? t("twoFactor.forced.done") : t("twoFactor.forced.intro")}
    >
      {status.data === undefined ? (
        <p role="status">{t("common.loading")}</p>
      ) : status.data.available ? (
        <TwoFactorSetup
          needsPassword={false}
          wideButtons
          onEnabled={() => {
            setEnabled(true);
          }}
          onDone={() => {
            // The codes are noted: now the status says "enabled" and the app opens.
            void refresh();
          }}
        />
      ) : (
        <p role="alert">{t("twoFactor.unavailable")}</p>
      )}
      <Button
        type="button"
        variant="plain"
        tone="quiet"
        className="self-center"
        onClick={() => {
          logout.mutate();
        }}
      >
        {t("auth.logout")}
      </Button>
    </AuthPage>
  );
}
