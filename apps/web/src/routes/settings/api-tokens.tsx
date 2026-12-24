import {
  API_TOKEN_DAYS_DEFAULT,
  API_TOKENS_PER_USER,
  type ApiTokenInfo,
  type CreateApiTokenRequest,
  type CreatedApiToken,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useTwoFactorStatus } from "@/auth/two-factor";
import { ConfirmAction } from "@/components/confirm-action";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { RadioCard } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";

import { TOKENS_KEY } from "./query-keys";
import { Badge, Row, Section } from "./section";

/** How long a new token may live, in days; the server allows up to a year. */
const DAY_CHOICES = ["30", "90", "180", "365"] as const;
type Days = (typeof DAY_CHOICES)[number];

/**
 * Einstellungen → Sicherheit, "Zugriffstokens" (F5): tokens for scripts and other programs.
 * A new one asks for the password again, and for the code where there is a second factor; the
 * token itself is shown once, to copy. The list names each token with its last four
 * characters, when it was last used and when it runs out, and revokes it in two steps.
 */
export function ApiTokensSection() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const tokens = useQuery({
    queryKey: TOKENS_KEY,
    queryFn: () => api<ApiTokenInfo[]>("/auth/tokens"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api<undefined>(`/auth/tokens/${id}`, { method: "DELETE" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  });
  const [mode, setMode] = useState<"idle" | "new" | "shown">("idle");
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // Where the focus goes when "Token anlegen" is not there (ten tokens).
  const fullNote = useRef<HTMLParagraphElement>(null);
  const focusBack = useRef(false);
  useEffect(() => {
    if (mode !== "idle" || !focusBack.current) return;
    focusBack.current = false;
    (opener.current ?? fullNote.current)?.focus();
  });
  const close = () => {
    focusBack.current = true;
    setCreated(null);
    setMode("idle");
  };
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const list = tokens.data ?? [];
  const full = list.length >= API_TOKENS_PER_USER;

  return (
    <Section title={t("settings.tokens.title")} hint={t("settings.tokens.hint")}>
      <FormError
        message={
          tokens.error
            ? errorMessage(t, tokens.error)
            : revoke.error
              ? errorMessage(t, revoke.error)
              : null
        }
      />
      {tokens.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {tokens.isSuccess && list.length === 0 ? (
        <p className="text-muted-foreground">{t("settings.tokens.none")}</p>
      ) : null}
      {list.length > 0 ? (
        <ul aria-label={t("settings.tokens.title")} className="flex flex-col gap-2">
          {list.map((token) => (
            <Row key={token.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 font-medium break-words">
                  {token.name}
                  {token.readOnly ? <Badge>{t("settings.tokens.readOnlyBadge")}</Badge> : null}
                </span>
                <span className="text-sm text-muted-foreground">
                  {[
                    t("settings.tokens.suffix", { hint: token.hint }),
                    token.lastUsedAt
                      ? t("settings.tokens.lastUsed", {
                          date: time.format(new Date(token.lastUsedAt)),
                        })
                      : t("settings.tokens.neverUsed"),
                    t("settings.tokens.expires", { date: date.format(new Date(token.expiresAt)) }),
                  ].join(" · ")}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <ConfirmAction
                  label={t("settings.tokens.revokeLabel", { name: token.name })}
                  confirmLabel={t("settings.tokens.confirmRevoke")}
                  pending={revoke.isPending && revoke.variables === token.id}
                  onConfirm={() => {
                    revoke.mutate(token.id);
                  }}
                >
                  {t("settings.tokens.revoke")}
                </ConfirmAction>
              </div>
            </Row>
          ))}
        </ul>
      ) : null}
      {mode === "idle" && tokens.data !== undefined ? (
        full ? (
          <p ref={fullNote} tabIndex={-1} className="text-sm text-muted-foreground outline-none">
            {t("settings.tokens.full", { count: API_TOKENS_PER_USER })}
          </p>
        ) : (
          <div>
            <Button
              ref={opener}
              type="button"
              variant="secondary"
              onClick={() => {
                setMode("new");
              }}
            >
              {t("settings.tokens.new")}
            </Button>
          </div>
        )
      ) : null}
      {mode === "new" ? (
        <NewTokenForm
          onCancel={close}
          onCreated={(made) => {
            setCreated(made);
            setMode("shown");
            void queryClient.invalidateQueries({ queryKey: TOKENS_KEY });
          }}
        />
      ) : null}
      {mode === "shown" && created ? <ShownToken created={created} onDone={close} /> : null}
    </Section>
  );
}

/** The form for a new token: name, access, lifetime, and the password (and code) again. */
function NewTokenForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (made: CreatedApiToken) => void;
}) {
  const { t } = useTranslation();
  const twoFactor = useTwoFactorStatus();
  const needsCode = twoFactor.data?.enabled === true;
  const [name, setName] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [days, setDays] = useState<Days>(String(API_TOKEN_DAYS_DEFAULT) as Days);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const daysId = useId();
  const create = useMutation({
    // Password, code and the new token are not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: CreateApiTokenRequest) =>
      api<CreatedApiToken>("/auth/tokens", { method: "POST", body }),
    onSuccess: onCreated,
  });
  const ready = name.trim() !== "" && password !== "" && (!needsCode || code.trim().length >= 6);

  return (
    <form
      className="flex max-w-md flex-col gap-4 rounded-lg border bg-card p-3"
      aria-label={t("settings.tokens.new")}
      noValidate
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        if (!ready || create.isPending) return;
        create.mutate({
          name: name.trim(),
          readOnly,
          days: Number(days),
          password,
          ...(needsCode ? { code: code.trim() } : {}),
        });
      }}
    >
      <FormError message={create.error ? errorMessage(t, create.error) : null} />
      <FormField
        label={t("settings.tokens.name")}
        hint={t("settings.tokens.nameHint")}
        maxLength={60}
        // The form opened on request: the first field takes the focus.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 field-label">{t("settings.tokens.access")}</legend>
        <RadioCard
          name="token-access"
          value="write"
          title={t("settings.tokens.readWrite")}
          description={t("settings.tokens.readWriteHint")}
          checked={!readOnly}
          onChange={() => {
            setReadOnly(false);
          }}
        />
        <RadioCard
          name="token-access"
          value="read"
          title={t("settings.tokens.readOnly")}
          description={t("settings.tokens.readOnlyHint")}
          checked={readOnly}
          onChange={() => {
            setReadOnly(true);
          }}
        />
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={daysId} className="field-label">
          {t("settings.tokens.days")}
        </label>
        <Select
          id={daysId}
          value={days}
          onValueChange={setDays}
          options={DAY_CHOICES.map((value) => ({
            value,
            label: t("settings.tokens.daysOption", { count: Number(value) }),
          }))}
        />
      </div>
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
          {t("settings.tokens.create")}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The new token, this one time: to copy, then "Fertig". */
function ShownToken({ created, onDone }: { created: CreatedApiToken; onDone: () => void }) {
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
      <h4 ref={heading} id={headingId} tabIndex={-1} className="font-semibold outline-none">
        {t("settings.tokens.createdTitle", { name: created.info.name })}
      </h4>
      <p>{t("settings.tokens.createdHint")}</p>
      <code className="self-stretch rounded-lg border bg-background p-3 font-mono text-sm break-all">
        {created.token}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onDone}>
          {t("settings.tokens.done")}
        </Button>
        <CopyButton value={created.token} what={t("settings.tokens.copyWhat")} />
      </div>
    </section>
  );
}
