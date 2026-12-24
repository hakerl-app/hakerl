import {
  type CreatedWebhook,
  type CreateWebhookRequest,
  WEBHOOK_EVENTS,
  type WebhookDeliveryInfo,
  type WebhookEvent,
  type WebhookInfo,
  WEBHOOKS_PER_USER,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WebhookIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useTwoFactorStatus } from "@/auth/two-factor";
import { ConfirmAction } from "@/components/confirm-action";
import { CopyButton } from "@/components/copy-button";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { useProjects } from "@/projects/queries";

import { WEBHOOKS_KEY } from "./query-keys";
import { Badge, PageHead, Row } from "./section";
import { useWebhookStatus } from "./webhook-status";

/** The project of a webhook: one, or all the user sees. */
const ALL = "all";
/** Why the server refused an address, as the texts name it. */
const REFUSED = {
  "only https": "onlyHttps",
  "only port 443": "onlyPort",
  "address in the own network": "internal",
  "address with credentials": "credentials",
  "address invalid": "invalid",
} as const;

/**
 * Einstellungen → Schnittstellen (F5): the own webhooks, while the admin allows them. Make one
 * with address, project and events (password and code again); its secret for the signature is
 * shown once. Each webhook can send a test, show its last deliveries, be switched off and on,
 * and be deleted in two steps.
 */
export function InterfacesPage() {
  const { t } = useTranslation();
  const status = useWebhookStatus();
  const enabled = status.data?.enabled === true;
  const webhooks = useQuery({
    queryKey: WEBHOOKS_KEY,
    queryFn: () => api<WebhookInfo[]>("/webhooks"),
    enabled,
  });
  const [mode, setMode] = useState<"idle" | "new" | "shown">("idle");
  const [created, setCreated] = useState<CreatedWebhook | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const focusBack = useRef(false);
  useEffect(() => {
    if (mode !== "idle" || !focusBack.current) return;
    focusBack.current = false;
    opener.current?.focus();
  });
  const queryClient = useQueryClient();
  const close = () => {
    focusBack.current = true;
    setCreated(null);
    setMode("idle");
  };
  const list = webhooks.data ?? [];
  const full = list.length >= WEBHOOKS_PER_USER;

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        title={t("settings.webhooks.title")}
        hint={t("settings.webhooks.hint")}
        action={
          enabled && mode === "idle" && webhooks.isSuccess && !full ? (
            <Button
              ref={opener}
              type="button"
              onClick={() => {
                setMode("new");
              }}
            >
              {t("settings.webhooks.new")}
            </Button>
          ) : null
        }
      />
      <FormError
        message={
          status.error
            ? errorMessage(t, status.error)
            : webhooks.error
              ? errorMessage(t, webhooks.error)
              : null
        }
      />
      {status.isPending || (enabled && webhooks.isPending) ? (
        <p role="status">{t("common.loading")}</p>
      ) : null}
      {status.isSuccess && !enabled ? (
        <EmptyState icon={WebhookIcon} level={2} title={t("settings.webhooks.off")} />
      ) : null}
      {mode === "new" ? (
        <NewWebhookForm
          onCancel={close}
          onCreated={(made) => {
            setCreated(made);
            setMode("shown");
            void queryClient.invalidateQueries({ queryKey: WEBHOOKS_KEY });
          }}
        />
      ) : null}
      {mode === "shown" && created ? <ShownSecret created={created} onDone={close} /> : null}
      {enabled && webhooks.isSuccess && list.length === 0 && mode === "idle" ? (
        <EmptyState icon={WebhookIcon} level={2} title={t("settings.webhooks.none")} />
      ) : null}
      {enabled && full && mode === "idle" ? (
        <p className="text-sm text-muted-foreground">
          {t("settings.webhooks.full", { count: WEBHOOKS_PER_USER })}
        </p>
      ) : null}
      {list.length > 0 ? (
        <ul aria-label={t("settings.webhooks.list")} className="flex flex-col gap-2">
          {list.map((webhook) => (
            <WebhookRow key={webhook.id} webhook={webhook} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** One webhook: what it is, how it stands, and what can be done with it. */
function WebhookRow({ webhook }: { webhook: WebhookInfo }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const projects = useProjects();
  const [open, setOpen] = useState(false);
  const deliveriesId = useId();
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const settle = () => queryClient.invalidateQueries({ queryKey: WEBHOOKS_KEY });
  const deliveriesKey = [...WEBHOOKS_KEY, webhook.id, "deliveries"] as const;
  const deliveries = useQuery({
    queryKey: deliveriesKey,
    queryFn: () => api<WebhookDeliveryInfo[]>(`/webhooks/${webhook.id}/deliveries`),
    enabled: open,
    // While something waits, the list asks again every two seconds.
    refetchInterval: (query) =>
      query.state.data?.some((entry) => entry.state === "PENDING") ? 2000 : false,
  });
  const toggle = useMutation({
    mutationFn: (active: boolean) =>
      api<WebhookInfo>(`/webhooks/${webhook.id}`, { method: "PATCH", body: { active } }),
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: () => api<undefined>(`/webhooks/${webhook.id}`, { method: "DELETE" }),
    onSettled: settle,
  });
  const test = useMutation({
    mutationFn: () =>
      api<WebhookDeliveryInfo>(`/webhooks/${webhook.id}/test`, { method: "POST", body: {} }),
    onSuccess: () => {
      setOpen(true);
      // The test waits in the list until it went out; the list asks again while it waits.
      void queryClient.invalidateQueries({ queryKey: deliveriesKey });
    },
  });
  const project =
    webhook.projectId === null
      ? t("settings.webhooks.allProjects")
      : (projects.data?.find((entry) => entry.id === webhook.projectId)?.name ??
        t("settings.webhooks.someProject"));
  const name = `${webhook.host} …${webhook.hint}`;
  const state =
    webhook.disabledAt !== null ? "disabled" : webhook.active ? "active" : ("off" as const);
  const error = toggle.error ?? remove.error ?? test.error;

  return (
    <Row>
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 font-medium break-all">
          {name}
          <Badge tone={state === "active" ? "accent" : "neutral"}>
            {t(`settings.webhooks.state.${state}`)}
          </Badge>
        </span>
        <span className="text-sm break-words text-muted-foreground">
          {[
            project,
            t("settings.webhooks.eventCount", { count: webhook.events.length }),
            webhook.lastSuccessAt
              ? t("settings.webhooks.lastSuccess", {
                  date: time.format(new Date(webhook.lastSuccessAt)),
                })
              : t("settings.webhooks.neverSent"),
          ].join(" · ")}
        </span>
        {webhook.lastError ? (
          <span className="text-sm break-words text-muted-foreground">
            {t("settings.webhooks.lastError", {
              reason: webhook.lastError,
              count: webhook.failures,
            })}
          </span>
        ) : null}
        {state === "disabled" ? (
          <span className="text-sm text-muted-foreground">
            {t("settings.webhooks.disabledHint")}
          </span>
        ) : null}
        <FormError message={error ? errorMessage(t, error) : null} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          aria-label={t("settings.webhooks.testLabel", { name })}
          disabled={test.isPending || state !== "active"}
          onClick={() => {
            test.mutate();
          }}
        >
          {t("settings.webhooks.test")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-expanded={open}
          aria-controls={deliveriesId}
          aria-label={t("settings.webhooks.deliveriesLabel", { name })}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {t("settings.webhooks.deliveries")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-label={t(
            state === "active" ? "settings.webhooks.offLabel" : "settings.webhooks.onLabel",
            {
              name,
            },
          )}
          disabled={toggle.isPending}
          onClick={() => {
            toggle.mutate(state !== "active");
          }}
        >
          {t(state === "active" ? "settings.webhooks.switchOff" : "settings.webhooks.switchOn")}
        </Button>
        <ConfirmAction
          label={t("settings.webhooks.deleteLabel", { name })}
          confirmLabel={t("settings.webhooks.confirmDelete")}
          pending={remove.isPending}
          onConfirm={() => {
            remove.mutate();
          }}
        >
          {t("settings.webhooks.delete")}
        </ConfirmAction>
      </div>
      {open ? (
        <div id={deliveriesId} className="basis-full">
          {deliveries.isPending ? <p role="status">{t("common.loading")}</p> : null}
          {deliveries.data?.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("settings.webhooks.noDeliveries")}</p>
          ) : null}
          {deliveries.data && deliveries.data.length > 0 ? (
            <ol
              aria-label={t("settings.webhooks.deliveriesOf", { name })}
              className="flex flex-col"
            >
              {deliveries.data.map((delivery) => (
                <li
                  key={delivery.id}
                  className="flex flex-col gap-0.5 border-b py-2 text-sm last:border-b-0"
                >
                  <span className="font-medium">
                    {t(`settings.webhooks.event.${delivery.event}`)} ·{" "}
                    {t(`settings.webhooks.delivery.${delivery.state}`)}
                  </span>
                  <span className="break-words text-muted-foreground">
                    <time dateTime={delivery.createdAt}>
                      {time.format(new Date(delivery.createdAt))}
                    </time>
                    {delivery.attempts > 1
                      ? ` · ${t("settings.webhooks.attempts", { count: delivery.attempts })}`
                      : ""}
                    {delivery.lastError ? ` · ${delivery.lastError}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </Row>
  );
}

/** The form for a new webhook. */
function NewWebhookForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (made: CreatedWebhook) => void;
}) {
  const { t } = useTranslation();
  const twoFactor = useTwoFactorStatus();
  const needsCode = twoFactor.data?.enabled === true;
  const projects = useProjects();
  const [url, setUrl] = useState("");
  const [project, setProject] = useState<string>(ALL);
  const [events, setEvents] = useState<WebhookEvent[]>(["task.created", "task.done"]);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const projectId = useId();
  const create = useMutation({
    // Password, code and the secret are not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: CreateWebhookRequest) =>
      api<CreatedWebhook>("/webhooks", { method: "POST", body }),
    onSuccess: onCreated,
  });
  const ready =
    url.trim() !== "" &&
    events.length > 0 &&
    password !== "" &&
    (!needsCode || code.trim().length >= 6);
  const reason = (() => {
    const error = create.error;
    if (!(error instanceof ApiRequestError) || error.code !== "WEBHOOK_ADDRESS_REFUSED")
      return null;
    const why = error.details["reason"];
    return typeof why === "string" && why in REFUSED ? REFUSED[why as keyof typeof REFUSED] : null;
  })();

  return (
    <form
      className="flex max-w-xl flex-col gap-4 rounded-lg border bg-card p-3"
      aria-label={t("settings.webhooks.new")}
      noValidate
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        if (!ready || create.isPending) return;
        create.mutate({
          url: url.trim(),
          projectId: project === ALL ? null : project,
          events,
          password,
          ...(needsCode ? { code: code.trim() } : {}),
        });
      }}
    >
      <FormError
        message={
          create.error
            ? reason
              ? t(`settings.webhooks.refused.${reason}`)
              : errorMessage(t, create.error)
            : null
        }
      />
      <FormField
        label={t("settings.webhooks.url")}
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        placeholder="https://n8n.example.com/webhook/hakerl"
        hint={t("settings.webhooks.urlHint")}
        maxLength={2000}
        // The form opened on request: the first field takes the focus.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={url}
        onChange={(event) => {
          setUrl(event.target.value);
        }}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={projectId} className="field-label">
          {t("settings.webhooks.project")}
        </label>
        <Select
          id={projectId}
          value={project}
          onValueChange={setProject}
          options={[
            { value: ALL, label: t("settings.webhooks.allProjects") },
            ...(projects.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
          ]}
        />
      </div>
      <fieldset className="flex flex-col">
        <legend className="mb-1.5 field-label">{t("settings.webhooks.events")}</legend>
        {WEBHOOK_EVENTS.map((event) => (
          <label key={event} className="flex min-h-11 cursor-pointer items-center gap-2.5">
            <Checkbox
              checked={events.includes(event)}
              onChange={(change) => {
                setEvents((current) =>
                  change.target.checked
                    ? WEBHOOK_EVENTS.filter((entry) => entry === event || current.includes(entry))
                    : current.filter((entry) => entry !== event),
                );
              }}
            />
            <span>{t(`settings.webhooks.event.${event}`)}</span>
          </label>
        ))}
      </fieldset>
      <FormField
        label={t("auth.currentPassword")}
        type="password"
        autoComplete="current-password"
        hint={t("settings.tokens.passwordHint")}
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
      {needsCode ? (
        <FormField
          label={t("twoFactor.code")}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          hint={t("twoFactor.login.hint")}
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={create.isPending || !ready}>
          {t("settings.webhooks.create")}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The secret of the signature, this one time: to copy, then "Fertig". */
function ShownSecret({ created, onDone }: { created: CreatedWebhook; onDone: () => void }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    // The view replaces the form that was just sent: the focus goes to what is new.
    heading.current?.focus();
  }, []);
  return (
    <section
      aria-labelledby={headingId}
      className="flex max-w-xl flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <h3 ref={heading} id={headingId} tabIndex={-1} className="outline-none">
        {t("settings.webhooks.secretTitle", {
          name: `${created.webhook.host} …${created.webhook.hint}`,
        })}
      </h3>
      <p>{t("settings.webhooks.secretHint")}</p>
      <code className="self-stretch rounded-lg border bg-background p-3 font-mono text-sm break-all">
        {created.secret}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onDone}>
          {t("settings.webhooks.done")}
        </Button>
        <CopyButton value={created.secret} what={t("settings.webhooks.copyWhat")} />
      </div>
    </section>
  );
}
