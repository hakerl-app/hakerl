import type { CreateCustomerRequest, CustomerInfo, UpdateCustomerRequest } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, BuildingIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { useFieldErrors } from "@/lib/use-field-errors";

import { Badge, Group, GroupRow, PageHead } from "./section";

const CUSTOMERS_KEY = ["customers"] as const;

/**
 * Einstellungen → Kunden (C16, admins only). The list comes first (V12): a customer is
 * created in a dialog, renamed right in its row, and archived from the menu of the row.
 */
export function CustomersPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);

  const customers = useQuery({
    queryKey: CUSTOMERS_KEY,
    queryFn: () => api<CustomerInfo[]>("/customers"),
  });
  // Every list of customers, also the one of active customers that projects and tasks offer.
  const refresh = () => queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateCustomerRequest }) =>
      api<CustomerInfo>(`/customers/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  // Names change in their row; how that went is said there (V11), not above the page.
  const rename = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateCustomerRequest }) =>
      api<CustomerInfo>(`/customers/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  const failure = customers.error ?? update.error;
  const archived = customers.data?.filter((entry) => entry.status === "ARCHIVED").length ?? 0;
  // The button at the top: where the focus goes when its row or the empty list is gone.
  const createButton = useRef<HTMLButtonElement>(null);
  const open = () => {
    setCreating(true);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title={t("settings.customers.title")}
        hint={
          customers.data
            ? [
                t("settings.customers.count", { count: customers.data.length }),
                ...(archived > 0
                  ? [t("settings.customers.archivedCount", { count: archived })]
                  : []),
              ].join(", ")
            : undefined
        }
        action={
          <Button ref={createButton} type="button" onClick={open}>
            <PlusIcon aria-hidden="true" />
            {t("settings.customers.create")}
          </Button>
        }
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {customers.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {customers.data?.length === 0 ? (
        <EmptyState
          icon={BuildingIcon}
          level={3}
          title={t("settings.customers.emptyTitle")}
          text={t("settings.customers.empty")}
          action={
            <Button type="button" variant="secondary" onClick={open}>
              <PlusIcon aria-hidden="true" />
              {t("settings.customers.create")}
            </Button>
          }
        />
      ) : null}
      {customers.data && customers.data.length > 0 ? (
        <>
          <Group as="ul" label={t("settings.customers.title")}>
            {customers.data.map((customer) => {
              const isArchived = customer.status === "ARCHIVED";
              return (
                <GroupRow as="li" key={customer.id}>
                  <div className="flex min-w-0 flex-1 basis-48 flex-col items-start gap-0.5">
                    <InlineName
                      value={customer.name}
                      label={t("settings.renameLabel", { name: customer.name })}
                      fieldLabel={t("settings.nameOf", { name: customer.name })}
                      onSave={(name) => rename.mutateAsync({ id: customer.id, changes: { name } })}
                    />
                    <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                      {customer.code}
                      {/* Only what is not as usual carries a mark. */}
                      {isArchived ? <Badge>{t("settings.customers.archived")}</Badge> : null}
                    </span>
                  </div>
                  <div className="ml-auto flex items-center">
                    <RowMenu
                      label={t("settings.menuOf", { name: customer.name })}
                      entries={[
                        {
                          label: t(
                            isArchived
                              ? "settings.customers.reactivate"
                              : "settings.customers.archive",
                          ),
                          icon: isArchived ? ArchiveRestoreIcon : ArchiveIcon,
                          disabled: update.isPending,
                          onSelect: () => {
                            update.mutate({
                              id: customer.id,
                              changes: { status: isArchived ? "ACTIVE" : "ARCHIVED" },
                            });
                          },
                        },
                      ]}
                    />
                  </div>
                </GroupRow>
              );
            })}
          </Group>
          <p className="text-sm text-muted-foreground">{t("settings.customers.archivedHint")}</p>
        </>
      ) : null}
      <CreateCustomerDialog
        // The empty list and its button are gone once the first entry is there.
        returnFocus={() => createButton.current}
        open={creating}
        onOpenChange={setCreating}
        onCreated={() => {
          void refresh();
        }}
      />
    </div>
  );
}

/** The dialog for a new customer: its name and its short code. */
function CreateCustomerDialog({
  returnFocus,
  open,
  onOpenChange,
  onCreated,
}: {
  returnFocus: () => HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name" | "code">();
  const create = useMutation({
    mutationFn: (body: CreateCustomerRequest) =>
      api<CustomerInfo>("/customers", { method: "POST", body }),
  });
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName("");
      setCode("");
      check({});
      create.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      returnFocus={returnFocus}
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("settings.customers.create")}
      submitLabel={t("settings.customers.create")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        const complete = check({
          name: !name.trim() && t("validation.name"),
          code: !code.trim() && t("validation.customerCode"),
        });
        if (!complete) return;
        create.mutate(
          { name, code },
          {
            onSuccess: () => {
              change(false);
              onCreated();
            },
          },
        );
      }}
    >
      <FormField
        label={t("common.name")}
        name="new-customer-name"
        autoComplete="off"
        required
        maxLength={120}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <FormField
        label={t("settings.customers.code")}
        hint={t("settings.customers.codeHint")}
        name="new-customer-code"
        autoComplete="off"
        required
        maxLength={16}
        className="max-w-50"
        error={errors.code}
        value={code}
        onChange={(event) => {
          setCode(event.target.value);
          clear("code");
        }}
      />
    </FormDialog>
  );
}
