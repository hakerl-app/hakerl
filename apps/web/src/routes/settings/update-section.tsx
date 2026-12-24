import type { UpdateInfo, UpdateStep } from "@hakerl/shared";
import { CheckIcon, CircleCheckIcon, CircleIcon, LoaderCircleIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useTwoFactorStatus } from "@/auth/two-factor";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { isBusy, useUpdateInfo, useUpdateMutations } from "@/system/update-queries";

import { Badge, Group, GroupRow, Section } from "./section";
import { UpdateNotes } from "./update-notes";

const SETUP_COMMAND = "cd /opt/hakerl && ./scripts/setup-updater.sh";
/** The steps in their order; the way back is shown only when it is needed. */
const STEPS = ["check", "build", "backup", "switch"] as const satisfies readonly UpdateStep[];

/**
 * Einstellungen → System, "Version" (I10): the version that runs, the one that waits, what is
 * new, and the button that installs it. The work is done by a service on the host; without it
 * the page shows the one command that sets it up.
 */
export function UpdateSection({ version }: { version: string }) {
  const { t, i18n } = useTranslation();
  const query = useUpdateInfo();
  const { check } = useUpdateMutations();
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusBack = useRef(false);
  // The version this page was loaded with: a newer one on the server needs a fresh page.
  const [loaded] = useState(version);
  useEffect(() => {
    if (asking || !focusBack.current) return;
    focusBack.current = false;
    opener.current?.focus();
  });
  const info = query.data;
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const running = info?.version ?? version;
  const waits = info?.available != null && !isBusy(info) ? info.available : null;

  return (
    <Section title={t("settings.system.version.title")}>
      <Group>
        <GroupRow>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {t("settings.system.version.value", { version: running })}
              {waits !== null ? (
                <Badge tone="accent">{t("settings.system.update.waits", { version: waits })}</Badge>
              ) : null}
            </p>
            {info?.configured && info.checkedAt !== null ? (
              <p className="text-sm text-muted-foreground">
                {t(
                  waits === null && !isBusy(info)
                    ? "settings.system.update.upToDate"
                    : "settings.system.update.checkedAt",
                  { time: time.format(new Date(info.checkedAt)) },
                )}
              </p>
            ) : null}
          </div>
          {info?.configured && info.state !== "requested" && info.state !== "running" ? (
            <Button
              type="button"
              variant="secondary"
              disabled={check.isPending || info.state === "checking"}
              onClick={() => {
                check.mutate();
              }}
            >
              {t(
                info.state === "checking"
                  ? "settings.system.update.checking"
                  : "settings.system.update.check",
              )}
            </Button>
          ) : null}
        </GroupRow>
      </Group>
      <FormError
        message={
          check.error
            ? errorMessage(t, check.error)
            : info?.state === "failed" && info.error !== null
              ? t(`settings.system.update.error.${info.error}`, {
                  from: info.from ?? "",
                  to: info.to ?? "",
                })
              : null
        }
      />
      {info && !info.configured ? <SetUpHint /> : null}
      {info && (info.state === "requested" || info.state === "running") ? (
        <UpdateProgress info={info} unreachable={query.isError} />
      ) : null}
      {info?.state === "done" && info.to !== null && waits === null ? (
        <p role="status" className="flex items-center gap-2 font-medium">
          <CircleCheckIcon aria-hidden="true" className="size-4.5 shrink-0" />
          {t("settings.system.update.done", { version: info.to })}
        </p>
      ) : null}
      {info && info.version !== loaded ? (
        <div className="flex flex-col items-start gap-2">
          <p>{t("settings.system.update.reloadHint")}</p>
          <Button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
          >
            {t("settings.system.update.reload")}
          </Button>
        </div>
      ) : null}
      {info && waits !== null ? (
        <>
          {info.changelog === "" ? null : (
            <div
              role="region"
              aria-label={t("settings.system.update.notes")}
              // A box that scrolls takes the focus, so that the arrow keys reach its end.
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              className="flex max-h-80 flex-col gap-2 overflow-y-auto rounded-lg border bg-card p-4"
            >
              <UpdateNotes text={info.changelog} />
            </div>
          )}
          {asking ? (
            <StartForm
              version={waits}
              onClose={() => {
                focusBack.current = true;
                setAsking(false);
              }}
            />
          ) : (
            <div>
              <Button
                ref={opener}
                type="button"
                onClick={() => {
                  setAsking(true);
                }}
              >
                {t("settings.system.update.start", { version: waits })}
              </Button>
            </div>
          )}
        </>
      ) : null}
    </Section>
  );
}

/** Without the service: the one command that sets it up, to copy. */
function SetUpHint() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground">{t("settings.system.update.setUp")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 rounded-lg border bg-card p-3 font-mono text-sm break-words">
          {SETUP_COMMAND}
        </code>
        <CopyButton value={SETUP_COMMAND} what={t("settings.system.update.command")} />
      </div>
    </div>
  );
}

/** The password again (and the code), then the update starts. */
function StartForm({ version, onClose }: { version: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { start } = useUpdateMutations();
  const needsCode = useTwoFactorStatus().data?.enabled === true;
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const ready = password !== "" && (!needsCode || code.trim().length >= 6);
  return (
    <form
      className="flex max-w-md flex-col gap-4 rounded-lg border bg-card p-4"
      aria-label={t("settings.system.update.start", { version })}
      noValidate
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        if (!ready || start.isPending) return;
        start.mutate(
          { version, password, ...(needsCode ? { code: code.trim() } : {}) },
          { onSuccess: onClose },
        );
      }}
    >
      <p>{t("settings.system.update.startHint")}</p>
      <FormError message={start.error ? errorMessage(t, start.error) : null} />
      <FormField
        label={t("auth.currentPassword")}
        type="password"
        autoComplete="current-password"
        // The form opened on request: the first field takes the focus.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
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
        <Button type="submit" disabled={!ready || start.isPending}>
          {t("settings.system.update.confirm")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** How far the update is: the steps with their state in words, not only as a sign. */
function UpdateProgress({ info, unreachable }: { info: UpdateInfo; unreachable: boolean }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // It takes the place of the form that was just sent.
    if (document.activeElement === document.body) box.current?.focus();
  }, []);
  const steps: readonly UpdateStep[] = info.step === "rollback" ? [...STEPS, "rollback"] : STEPS;
  const at = info.step === null ? 0 : steps.indexOf(info.step);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none"
    >
      <p role="status" className="font-medium">
        {unreachable
          ? t("settings.system.update.restarting")
          : t("settings.system.update.running", {
              step: t(`settings.system.update.step.${steps[at] ?? "check"}`),
            })}
      </p>
      <ol className="flex flex-col gap-2">
        {steps.map((step, index) => {
          const state = index < at ? "over" : index === at ? "now" : "later";
          const Icon = { over: CheckIcon, now: LoaderCircleIcon, later: CircleIcon }[state];
          return (
            <li
              key={step}
              aria-current={state === "now" ? "step" : undefined}
              className={
                state === "later"
                  ? "flex items-center gap-2 text-muted-foreground"
                  : "flex items-center gap-2"
              }
            >
              <Icon
                aria-hidden="true"
                className={
                  state === "now"
                    ? "size-4.5 shrink-0 motion-safe:animate-spin"
                    : "size-4.5 shrink-0"
                }
              />
              {t(`settings.system.update.step.${step}`)}
              <span className="sr-only">{t(`settings.system.update.stepState.${state}`)}</span>
            </li>
          );
        })}
      </ol>
      <p className="text-sm text-muted-foreground">{t("settings.system.update.runningHint")}</p>
    </div>
  );
}
