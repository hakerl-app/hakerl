import { CompassIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { HOME_PATH } from "@/layout/navigation";

export function NotFoundPage({ text }: { text?: string }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={CompassIcon}
      title={text ?? t("pages.notFound.text")}
      action={
        <Button asChild variant="secondary">
          <Link to={HOME_PATH}>{t("pages.notFound.action")}</Link>
        </Button>
      }
    />
  );
}
