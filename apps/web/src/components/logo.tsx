import { useTranslation } from "react-i18next";
import { Link } from "react-router";

/** Product mark from the design reference: accent square with a check mark, plus the name. */
export function Logo() {
  const { t } = useTranslation();
  return (
    // As wide as it is: in the drawer of a phone the button to close it stands beside it.
    <Link to="/" className="flex min-h-11 items-center self-start gap-2.5 rounded-md">
      <span
        aria-hidden="true"
        className="inline-flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
      <span className="font-heading text-lg font-semibold">{t("app.name")}</span>
    </Link>
  );
}
