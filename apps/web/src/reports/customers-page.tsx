import type { CustomerOverview } from "@hakerl/shared";
import { AlertCircleIcon, ArchiveIcon, BuildingIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";

import { useCustomerOverview } from "./queries";
import { ReportNav } from "./report-nav";

/**
 * "Kunden" (C17): every active customer with the number of open and overdue tasks the user
 * reads; archived ones on request. Each row leads to the page of the customer.
 */
export function CustomersOverviewPage() {
  const { t } = useTranslation();
  const user = useUser();
  const customers = useCustomerOverview();
  const [withArchived, setWithArchived] = useState(false);
  const archived = customers.data?.filter((entry) => entry.status === "ARCHIVED").length ?? 0;
  const shown =
    customers.data?.filter((entry) => withArchived || entry.status !== "ARCHIVED") ?? [];
  return (
    <div className="flex max-w-180 flex-col gap-6">
      <ReportNav />
      <p className="text-muted-foreground">{t("reports.customers.intro")}</p>
      <FormError message={customers.error ? errorMessage(t, customers.error) : null} />
      {customers.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {customers.data?.length === 0 ? (
        <EmptyState
          icon={BuildingIcon}
          title={t("reports.customers.emptyTitle")}
          text={t(
            user.role === "ADMIN"
              ? "reports.customers.emptyAdmin"
              : "reports.customers.emptyMember",
          )}
          action={
            user.role === "ADMIN" ? (
              <Button asChild variant="secondary">
                <Link to="/settings/customers">{t("reports.customers.manage")}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {shown.length > 0 ? (
        <ul
          aria-label={t("pages.customers.title")}
          className="flex flex-col divide-y rounded-lg border bg-card"
        >
          {shown.map((customer) => (
            <CustomerRow key={customer.id} customer={customer} />
          ))}
        </ul>
      ) : null}
      {archived > 0 ? (
        <Button
          type="button"
          variant="plain"
          tone="quiet"
          className="self-start"
          aria-pressed={withArchived}
          onClick={() => {
            setWithArchived((value) => !value);
          }}
        >
          <ArchiveIcon aria-hidden="true" />
          {t("reports.customers.showArchived", { count: archived })}
        </Button>
      ) : null}
    </div>
  );
}

function CustomerRow({ customer }: { customer: CustomerOverview }) {
  const { t } = useTranslation();
  return (
    <li>
      <Link
        to={`/reports/customers/${customer.id}`}
        className="flex min-h-13 items-center gap-3 px-4 py-2 hover:bg-muted"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="name-wrap font-medium">{customer.name}</span>
          <span className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {customer.status === "ARCHIVED" ? <span>{t("reports.customers.archived")}</span> : null}
            <span>
              {customer.open > 0
                ? t("nav.count", { count: customer.open })
                : t("reports.customers.nothingOpen")}
            </span>
            <Overdue count={customer.overdue} />
          </span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/** "2 überfällig" with its sign; nothing when there is none. */
export function Overdue({ count }: { count: number }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-destructive">
      <AlertCircleIcon aria-hidden="true" className="size-3.5" />
      {t("reports.customers.overdue", { count })}
    </span>
  );
}
