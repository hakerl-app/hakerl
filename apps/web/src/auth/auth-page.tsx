import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { DeviceLanguageSwitch } from "@/components/language-switch";
import { cn } from "@/lib/utils";
import { Backdrop } from "@/theme/backdrop";
import { PageEdge } from "@/theme/page-edge";

/** Centred card for the pages outside the app shell (sign-in, password change). */
export function AuthPage({
  title,
  intro,
  wide = false,
  children,
}: {
  title: string;
  intro?: string;
  /** For a page with steps instead of a few fields. */
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center bg-background pt-[calc(1rem+var(--inset-top))] pr-[calc(1rem+var(--inset-right))] pb-[calc(1rem+var(--inset-bottom))] pl-[calc(1rem+var(--inset-left))] text-foreground">
      <Backdrop />
      <PageEdge />
      <div
        className={cn(
          "flex w-full flex-col gap-6 rounded-lg border bg-card p-6",
          wide ? "max-w-md max-sm:p-5" : "max-w-sm",
        )}
      >
        <div className="flex items-center gap-2.5">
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
          <DeviceLanguageSwitch className="ml-auto" />
        </div>
        <div className="flex flex-col gap-1">
          <h1 className={cn("font-heading", wide ? "text-2xl" : "text-3xl")}>{title}</h1>
          {intro ? <p className="text-muted-foreground">{intro}</p> : null}
        </div>
        {children}
      </div>
    </main>
  );
}
