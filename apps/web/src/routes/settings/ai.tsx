import {
  AI_FUNCTIONS,
  AI_WEB_DOMAIN,
  AI_WEB_DOMAINS_MAX,
  AI_WEB_SEARCHES_MAX,
  type AiCheck,
  type AiFunction,
  type AiModelPrice,
  type AiSettingsInfo,
} from "@hakerl/shared";
import { PlusIcon, TrashIcon, TriangleAlertIcon } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { formatAmount, formatCost, formatUsd, parseAmount } from "@/ai/amount";
import { useAiSettings, useAiSettingsMutations } from "@/ai/queries";
import { UsageSection } from "@/ai/usage-section";
import { errorMessage } from "@/auth/error-message";
import { CheckLine } from "@/components/check-line";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { GroupHead } from "@/components/group-head";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { FormDialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { useSavedHint } from "@/lib/use-saved-hint";

import { Group, GroupRow } from "./section";

const TABS = ["general", "budget", "models", "usage"] as const;
type Tab = (typeof TABS)[number];

/**
 * Einstellungen → KI (K6, spec 6.2 and 8), for admins, on four sub-pages (V25):
 * "Allgemein" with the switch for the whole installation, the API key and how the budget
 * stands; "Budget" with the budget and the limits; "Modelle" with model and price per function;
 * "Verbrauch" with what was used (K7). The key is typed in here and never shown again.
 */
export function AiSettingsPage() {
  const { t } = useTranslation();
  const settings = useAiSettings();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((entry) => entry === params.get("tab")) ?? "general";
  const show = (next: Tab) => {
    setParams(next === "general" ? {} : { tab: next }, { replace: true });
  };
  // A sub-page stays on the page once it was shown, out of sight while another one is: what
  // was typed there and not saved yet is still there when the user comes back. The usage is
  // only asked for once it is looked at.
  const [seen, setSeen] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
  if (!seen.has(tab)) setSeen(new Set([...seen, tab]));
  // "Budget ändern" takes the focus along into the field of the budget: its own button is
  // gone with the sub-page it stood on.
  const focusBudget = useRef(false);
  const budgetPage = useRef<HTMLElement>(null);
  useEffect(() => {
    if (tab !== "budget" || !focusBudget.current) return;
    focusBudget.current = false;
    budgetPage.current?.querySelector<HTMLElement>("input")?.focus();
  }, [tab]);
  const page = (entry: Tab, body: ReactNode, ref?: RefObject<HTMLElement | null>) =>
    seen.has(entry) ? (
      <section
        key={entry}
        ref={ref}
        aria-label={t(`settings.ai.tab.${entry}`)}
        hidden={tab !== entry}
        className="flex flex-col gap-4"
      >
        {body}
      </section>
    ) : null;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2>{t("settings.ai.title")}</h2>
        <p className="text-muted-foreground">{t("settings.ai.hint")}</p>
      </div>
      <Segmented
        name="ai-tab"
        aria-label={t("settings.ai.tabs")}
        className="self-start max-sm:self-stretch max-[24rem]:hidden"
        value={tab}
        onValueChange={show}
        options={TABS.map((entry) => ({ value: entry, label: t(`settings.ai.tab.${entry}`) }))}
      />
      {/* Below 384 px the four parts do not fit next to each other (W1): a select instead. */}
      <Select
        aria-label={t("settings.ai.tabs")}
        className="min-[24rem]:hidden"
        value={tab}
        onValueChange={show}
        options={TABS.map((entry) => ({ value: entry, label: t(`settings.ai.tab.${entry}`) }))}
      />
      <FormError message={settings.error ? errorMessage(t, settings.error) : null} />
      {settings.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {settings.data ? (
        <>
          {page(
            "general",
            <GeneralTab
              settings={settings.data}
              onBudget={() => {
                focusBudget.current = true;
                show("budget");
              }}
            />,
          )}
          {page("budget", <LimitsTab settings={settings.data} />, budgetPage)}
          {page("models", <ModelsTab settings={settings.data} />)}
          {page("usage", <UsageSection />)}
        </>
      ) : null}
    </div>
  );
}

interface TabProps {
  settings: AiSettingsInfo;
}

/** The switch for the whole installation, the API key and how the budget stands. */
function GeneralTab({ settings, onBudget }: TabProps & { onBudget: () => void }) {
  const { t } = useTranslation();
  const { update, removeKey, check } = useAiSettingsMutations();
  // The choice shows at once, while it is on its way to the server.
  const enabled = usePendingChoice(settings.enabled);
  const images = usePendingChoice(settings.allowImages);
  const voice = usePendingChoice(settings.allowVoice);
  const web = usePendingChoice(settings.webSearch.allowed);
  const state = !enabled.value ? "off" : settings.hasKey ? "on" : "noKey";
  const [typing, setTyping] = useState(false);
  const saved = useSavedHint();
  const failure = update.error ?? removeKey.error;
  return (
    <>
      {settings.secretConfigured ? null : (
        <p className="flex items-start gap-2 rounded-lg border p-3 font-medium">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span>{t("settings.ai.key.noSecret")}</span>
        </p>
      )}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      <Group>
        {/* It takes effect at once (V11). */}
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.ai.enable")}
          description={<span role="status">{t(`settings.ai.state.${state}`)}</span>}
          checked={enabled.value}
          onCheckedChange={(next) => {
            update.mutate({ enabled: next }, { onSettled: enabled.choose(next) });
          }}
        />
        <GroupRow>
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
            <p className="font-medium">{t("settings.ai.key.title")}</p>
            <p className="text-sm text-muted-foreground">
              {settings.hasKey
                ? t("settings.ai.key.stored", { hint: settings.keyHint ?? "" })
                : t("settings.ai.key.none")}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <SavedHint shown={saved.shown} className="mr-1" />
            <Button
              type="button"
              variant="secondary"
              aria-label={t(settings.hasKey ? "settings.ai.key.replace" : "settings.ai.key.store")}
              disabled={!settings.secretConfigured}
              onClick={() => {
                setTyping(true);
              }}
            >
              {t(settings.hasKey ? "settings.ai.key.replaceShort" : "settings.ai.key.storeShort")}
            </Button>
            {settings.hasKey ? (
              <ConfirmAction
                variant="plain"
                tone="danger"
                label={t("settings.ai.key.remove")}
                confirmLabel={t("settings.ai.key.removeConfirm")}
                pending={removeKey.isPending}
                onConfirm={() => {
                  removeKey.mutate();
                }}
              >
                {t("settings.ai.key.removeShort")}
              </ConfirmAction>
            ) : null}
          </div>
        </GroupRow>
        {/* Also while the AI is off: first check, then switch on (I12). */}
        {settings.hasKey ? (
          <GroupRow>
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
              <p className="font-medium">{t("settings.ai.check.title")}</p>
              <p className="text-sm text-muted-foreground">{t("settings.ai.check.hint")}</p>
              <div role="status">{check.data ? <AiCheckResult result={check.data} /> : null}</div>
              <FormError message={check.error ? errorMessage(t, check.error) : null} />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="ml-auto"
              loading={check.isPending}
              onClick={() => {
                check.mutate();
              }}
            >
              {t("settings.ai.check.button")}
            </Button>
          </GroupRow>
        ) : null}
      </Group>
      {/* More than text (K12, K13): off until the admin allows it; each says where it goes. */}
      <Group label={t("settings.ai.beyond.title")}>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.ai.beyond.images")}
          description={t("settings.ai.beyond.imagesHint")}
          checked={images.value}
          onCheckedChange={(next) => {
            update.mutate({ allowImages: next }, { onSettled: images.choose(next) });
          }}
        />
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.ai.beyond.voice")}
          description={t("settings.ai.beyond.voiceHint")}
          checked={voice.value}
          onCheckedChange={(next) => {
            update.mutate({ allowVoice: next }, { onSettled: voice.choose(next) });
          }}
        />
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.ai.beyond.web")}
          description={t("settings.ai.beyond.webHint")}
          checked={web.value}
          onCheckedChange={(next) => {
            update.mutate({ webSearch: { allowed: next } }, { onSettled: web.choose(next) });
          }}
        />
        {settings.webSearch.allowed ? <WebSearchLimits settings={settings} /> : null}
      </Group>
      <BudgetState settings={settings} onBudget={onBudget} />
      <KeyDialog open={typing} onOpenChange={setTyping} onSaved={saved.flash} />
    </>
  );
}

/** The result of the check (I12): one line per model, one for the web search, and the cost. */
function AiCheckResult({ result }: { result: AiCheck }) {
  const { t, i18n } = useTranslation();
  return (
    <ul className="flex flex-col gap-1">
      {result.models.map(({ model, state }) => (
        <li key={model}>
          <CheckLine ok={state === "OK"}>
            {t(`settings.ai.check.model.${state}`, { model })}
          </CheckLine>
        </li>
      ))}
      {result.webSearch ? (
        <li>
          <CheckLine ok={result.webSearch === "OK"}>
            {t(`settings.ai.check.web.${result.webSearch}`)}
          </CheckLine>
        </li>
      ) : null}
      <li className="text-sm text-muted-foreground">
        {t("settings.ai.check.cost", {
          cost: formatCost(result.costUsd, i18n.language),
        })}
      </li>
    </ul>
  );
}

/** The sites of the field, one per line, as the server takes them: no "https://", no "/" at the end. */
const sitesOf = (text: string) => [
  ...new Set(
    text
      .split(/[\n,;]/)
      .map((line) =>
        line
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, "")
          .replace(/\/+$/, ""),
      )
      .filter((line) => line !== ""),
  ),
];

/** How far the web search may go (K10): searches per call, their price, and which sites. */
function WebSearchLimits({ settings }: TabProps) {
  const { t, i18n } = useTranslation();
  const { update } = useAiSettingsMutations();
  const stored = settings.webSearch;
  const [searches, setSearches] = useState(String(stored.maxSearches));
  const [price, setPrice] = useState(formatAmount(stored.pricePerThousandUsd, i18n.language));
  const [sites, setSites] = useState(stored.domains.join("\n"));
  const sitesId = useId();
  const saved = useSavedHint();

  const maxSearches = /^\d+$/.test(searches.trim()) ? Number(searches) : 0;
  const pricePerThousandUsd = parseAmount(price);
  const domains = sitesOf(sites);
  const wrong = domains.find((site) => site.length > 200 || !AI_WEB_DOMAIN.test(site));
  const errors = {
    searches:
      maxSearches < 1 || maxSearches > AI_WEB_SEARCHES_MAX
        ? t("settings.ai.web.searchesError", { max: AI_WEB_SEARCHES_MAX })
        : undefined,
    price:
      pricePerThousandUsd === null || pricePerThousandUsd > 100_000
        ? t("settings.ai.web.priceError")
        : undefined,
    sites:
      wrong !== undefined
        ? t("settings.ai.web.sitesError", { site: wrong })
        : domains.length > AI_WEB_DOMAINS_MAX
          ? t("settings.ai.web.sitesMany", { max: AI_WEB_DOMAINS_MAX })
          : undefined,
  };
  const valid = !errors.searches && !errors.price && !errors.sites;
  const changed =
    maxSearches !== stored.maxSearches ||
    pricePerThousandUsd !== stored.pricePerThousandUsd ||
    domains.join("\n") !== stored.domains.join("\n");
  return (
    <form
      noValidate
      aria-label={t("settings.ai.web.title")}
      className="flex flex-col gap-4 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || !changed || pricePerThousandUsd === null) return;
        update.mutate(
          { webSearch: { maxSearches, pricePerThousandUsd, domains } },
          {
            onSuccess: () => {
              setSites(domains.join("\n"));
              saved.flash();
            },
          },
        );
      }}
    >
      <FormField
        label={t("settings.ai.web.searches")}
        hint={t("settings.ai.web.searchesHint")}
        inputMode="numeric"
        className="max-w-50"
        error={errors.searches}
        value={searches}
        onChange={(event) => {
          setSearches(event.target.value);
        }}
      />
      <FormField
        label={t("settings.ai.web.price")}
        hint={t("settings.ai.web.priceHint")}
        inputMode="decimal"
        className="max-w-50"
        error={errors.price}
        value={price}
        onChange={(event) => {
          setPrice(event.target.value);
        }}
      />
      <div className="flex max-w-140 flex-col gap-1">
        <label htmlFor={sitesId} className="field-label">
          {t("settings.ai.web.sites")}
        </label>
        <textarea
          id={sitesId}
          rows={3}
          className="field field-area w-full"
          spellCheck={false}
          autoCapitalize="none"
          aria-describedby={`${sitesId}-hint`}
          aria-invalid={errors.sites ? true : undefined}
          value={sites}
          onChange={(event) => {
            setSites(event.target.value);
          }}
        />
        <p
          id={`${sitesId}-hint`}
          className={errors.sites ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {errors.sites ?? t("settings.ai.web.sitesHint")}
        </p>
      </div>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={update.isPending} disabled={!valid || !changed}>
          {t("common.save")}
        </Button>
        <SavedHint shown={saved.shown} />
      </div>
    </form>
  );
}

/** The dialog for a new API key: one field, typed like a password, and "Speichern". */
function KeyDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { setKey } = useAiSettingsMutations();
  const [apiKey, setApiKey] = useState("");
  const change = (next: boolean) => {
    if (!next) {
      // The key is not kept in the page a moment longer than needed.
      setApiKey("");
      setKey.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      title={t("settings.ai.key.title")}
      description={t("settings.ai.key.hint")}
      submitLabel={t("common.save")}
      pending={setKey.isPending}
      disabled={apiKey.trim() === ""}
      error={setKey.error ? errorMessage(t, setKey.error) : null}
      onSubmit={() => {
        setKey.mutate(apiKey.trim(), {
          onSuccess: () => {
            change(false);
            onSaved();
          },
        });
      }}
    >
      <FormField
        label={t("settings.ai.key.field")}
        type="password"
        name="ai-api-key"
        // A password manager must not offer or keep this value: it is no sign-in.
        autoComplete="off"
        spellCheck={false}
        value={apiKey}
        onChange={(event) => {
          setApiKey(event.target.value);
        }}
      />
    </FormDialog>
  );
}

/** What the month has cost: the number large, the bar, and the state in words (V18). */
function BudgetState({ settings, onBudget }: TabProps & { onBudget: () => void }) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const month = new Intl.DateTimeFormat(i18n.language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${settings.month}-01T00:00:00.000Z`));
  const share =
    settings.monthlyBudgetUsd > 0
      ? Math.min(1, settings.spentUsd / settings.monthlyBudgetUsd)
      : settings.spentUsd > 0
        ? 1
        : 0;
  const percent = Math.round(share * 100);
  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <GroupHead id={headingId} level={3}>
        {t("settings.ai.limits.month", { month })}
      </GroupHead>
      <div className="flex flex-col gap-2.5 rounded-lg border bg-card p-4">
        <p className="text-muted-foreground">
          <span className="font-heading text-xl font-semibold text-foreground">
            {formatUsd(settings.spentUsd, i18n.language)}
          </span>{" "}
          {t("settings.ai.limits.ofBudget", {
            budget: formatUsd(settings.monthlyBudgetUsd, i18n.language),
          })}
        </p>
        {/* The track is the well, the filling the accent: at 0% nothing is filled. */}
        <div
          role="meter"
          aria-label={t("settings.ai.limits.meter")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={t("settings.ai.limits.percent", { percent })}
          className="h-1.5 overflow-hidden rounded-full bg-well"
        >
          <span
            data-fill
            className="block h-full rounded-full bg-primary"
            style={{ width: `${String(share * 100)}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {/* The state in words: the bar alone would be a colour and a length. */}
          <p className="text-sm text-muted-foreground">
            {t(`settings.ai.limits.state.${settings.budgetState}`)}
          </p>
          <Button type="button" variant="plain" tone="accent" onClick={onBudget}>
            {t("settings.ai.limits.change")}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Monthly budget, the limits per user and the length of what is sent: one form, one button. */
function LimitsTab({ settings }: TabProps) {
  const { t, i18n } = useTranslation();
  const { update } = useAiSettingsMutations();
  const [budget, setBudget] = useState(formatAmount(settings.monthlyBudgetUsd, i18n.language));
  const [daily, setDaily] = useState(String(settings.dailyLimit));
  const [perMinute, setPerMinute] = useState(String(settings.perMinuteLimit));
  const [chars, setChars] = useState(String(settings.maxInputChars));
  const saved = useSavedHint();

  const budgetValue = parseAmount(budget);
  const dailyValue = /^\d+$/.test(daily.trim()) ? Number(daily) : null;
  const perMinuteValue = /^\d+$/.test(perMinute.trim()) ? Number(perMinute) : null;
  const charsValue = /^\d+$/.test(chars.trim()) ? Number(chars) : null;
  const errors = {
    budget:
      // Two decimals at most. Compared with a little slack: 19.99 times 100 is
      // 1998.9999999999998 for a computer.
      budgetValue === null || Math.abs(budgetValue * 100 - Math.round(budgetValue * 100)) > 1e-6
        ? t("settings.ai.limits.budgetError")
        : undefined,
    daily:
      dailyValue === null || dailyValue < 1 || dailyValue > 10_000
        ? t("settings.ai.limits.dailyError")
        : undefined,
    perMinute:
      perMinuteValue === null || perMinuteValue < 1 || perMinuteValue > 1000
        ? t("settings.ai.limits.perMinuteError")
        : undefined,
    chars:
      charsValue === null || charsValue < 500 || charsValue > 200_000
        ? t("settings.ai.limits.charsError")
        : undefined,
  };
  const valid = !errors.budget && !errors.daily && !errors.perMinute && !errors.chars;
  // The button is locked while nothing is changed (V11).
  const changed =
    budgetValue !== settings.monthlyBudgetUsd ||
    dailyValue !== settings.dailyLimit ||
    perMinuteValue !== settings.perMinuteLimit ||
    charsValue !== settings.maxInputChars;

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (
      !valid ||
      !changed ||
      budgetValue === null ||
      dailyValue === null ||
      perMinuteValue === null ||
      charsValue === null
    ) {
      return;
    }
    update.mutate(
      {
        monthlyBudgetUsd: budgetValue,
        dailyLimit: dailyValue,
        perMinuteLimit: perMinuteValue,
        maxInputChars: charsValue,
      },
      { onSuccess: saved.flash },
    );
  };

  return (
    <>
      <p className="text-muted-foreground">{t("settings.ai.limits.hint")}</p>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <form className="flex max-w-140 flex-col gap-4" onSubmit={onSubmit} noValidate>
        <FormField
          label={t("settings.ai.limits.budget")}
          hint={t("settings.ai.limits.budgetHint")}
          inputMode="decimal"
          className="max-w-50"
          error={errors.budget}
          value={budget}
          onChange={(event) => {
            setBudget(event.target.value);
          }}
        />
        <FormField
          label={t("settings.ai.limits.daily")}
          hint={t("settings.ai.limits.dailyHint")}
          inputMode="numeric"
          className="max-w-50"
          error={errors.daily}
          value={daily}
          onChange={(event) => {
            setDaily(event.target.value);
          }}
        />
        <FormField
          label={t("settings.ai.limits.perMinute")}
          hint={t("settings.ai.limits.perMinuteHint")}
          inputMode="numeric"
          className="max-w-50"
          error={errors.perMinute}
          value={perMinute}
          onChange={(event) => {
            setPerMinute(event.target.value);
          }}
        />
        <FormField
          label={t("settings.ai.limits.chars")}
          hint={t("settings.ai.limits.charsHint")}
          inputMode="numeric"
          className="max-w-50"
          error={errors.chars}
          value={chars}
          onChange={(event) => {
            setChars(event.target.value);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={update.isPending} disabled={!valid || !changed}>
            {t("common.save")}
          </Button>
          <SavedHint shown={saved.shown} />
        </div>
      </form>
    </>
  );
}

interface PriceRow {
  model: string;
  input: string;
  output: string;
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/;

/**
 * Model per function and price per model. A function can only use a model of the price list:
 * without a price its calls could not be counted against the budget. So a new model is first
 * added to the list, with its prices, and then chosen. One form with one button (V11).
 */
function ModelsTab({ settings }: TabProps) {
  const { t, i18n } = useTranslation();
  const { update } = useAiSettingsMutations();
  const [models, setModels] = useState<Record<AiFunction, string>>({ ...settings.models });
  const [rows, setRows] = useState<PriceRow[]>(() =>
    Object.entries(settings.prices).map(([model, price]) => ({
      model,
      input: formatAmount(price.input, i18n.language),
      output: formatAmount(price.output, i18n.language),
    })),
  );
  const [added, setAdded] = useState("");
  const saved = useSavedHint();
  const baseId = useId();

  const inUse = new Set(Object.values(models));
  const name = added.trim();
  const addError =
    name === ""
      ? undefined
      : !MODEL_NAME.test(name) || name.length > 100
        ? t("settings.ai.models.nameError")
        : rows.some((row) => row.model === name)
          ? t("settings.ai.models.nameTaken")
          : undefined;
  const priced = rows.map((row) => ({
    ...row,
    inputValue: parseAmount(row.input),
    outputValue: parseAmount(row.output),
  }));
  const valid = priced.every((row) => row.inputValue !== null && row.outputValue !== null);
  // The button is locked while nothing is changed (V11).
  const changed =
    AI_FUNCTIONS.some((fn) => models[fn] !== settings.models[fn]) ||
    priced.length !== Object.keys(settings.prices).length ||
    priced.some((row) => {
      const stored = settings.prices[row.model];
      return stored?.input !== row.inputValue || stored.output !== row.outputValue;
    });

  const setRow = (model: string, change: Partial<PriceRow>) => {
    setRows((current) => current.map((row) => (row.model === model ? { ...row, ...change } : row)));
  };
  const onAdd = (event: SyntheticEvent) => {
    event.preventDefault();
    if (name === "" || addError) return;
    setRows((current) => [...current, { model: name, input: "0", output: "0" }]);
    setAdded("");
  };
  const onSave = () => {
    if (!valid || !changed) return;
    const prices: Record<string, AiModelPrice> = {};
    for (const row of priced) {
      if (row.inputValue !== null && row.outputValue !== null) {
        prices[row.model] = { input: row.inputValue, output: row.outputValue };
      }
    }
    update.mutate({ models, prices }, { onSuccess: saved.flash });
  };

  return (
    <>
      <p className="text-muted-foreground">{t("settings.ai.models.hint")}</p>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />

      <div className="flex flex-col">
        <GroupHead level={3}>{t("settings.ai.models.perFunction")}</GroupHead>
        {/*
          One field per function, in two columns: with the functions of Phase 8c the page
          still fits into 1440 × 900 (V25). On a phone one column.
        */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 pt-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {AI_FUNCTIONS.map((fn) => (
            <div key={fn} className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${baseId}-${fn}`} className="field-label">
                {t(`settings.ai.function.${fn}`)}
              </label>
              <Select
                id={`${baseId}-${fn}`}
                className="w-full"
                value={models[fn]}
                onValueChange={(model) => {
                  setModels((current) => ({ ...current, [fn]: model }));
                }}
                options={rows.map((row) => ({ value: row.model, label: row.model }))}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col">
        <GroupHead level={3}>{t("settings.ai.models.prices")}</GroupHead>
        <Group as="ul">
          {priced.map((row) => (
            <GroupRow key={row.model} as="li" className="min-h-13 gap-x-4 gap-y-2">
              {/* On a phone the name takes a line of its own, the prices the next. */}
              <p className="min-w-0 flex-1 basis-full font-medium break-all sm:basis-40">
                {row.model}
              </p>
              <PriceField
                label={t("settings.ai.models.input", { model: row.model })}
                short={t("settings.ai.models.inputShort")}
                value={row.input}
                invalid={row.inputValue === null}
                onChange={(input) => {
                  setRow(row.model, { input });
                }}
              />
              <PriceField
                label={t("settings.ai.models.output", { model: row.model })}
                short={t("settings.ai.models.outputShort")}
                value={row.output}
                invalid={row.outputValue === null}
                onChange={(output) => {
                  setRow(row.model, { output });
                }}
              />
              {inUse.has(row.model) ? (
                // A model in use stays in the list; saying so beats a dead button.
                <span className="flex h-control w-28 items-center text-sm text-muted-foreground">
                  {t("settings.ai.models.inUse")}
                </span>
              ) : (
                <span className="flex w-28">
                  <Button
                    type="button"
                    variant="icon"
                    aria-label={t("settings.ai.models.remove", { model: row.model })}
                    onClick={() => {
                      setRows((current) => current.filter((other) => other.model !== row.model));
                    }}
                  >
                    <TrashIcon aria-hidden="true" />
                  </Button>
                </span>
              )}
            </GroupRow>
          ))}
        </Group>
        {valid ? null : (
          <p className="mt-2 text-sm font-medium text-destructive">
            {t("settings.ai.models.priceError")}
          </p>
        )}
      </div>

      {/* Field and button in one line; hint and error below both. */}
      <form className="flex max-w-140 flex-col gap-1.5" onSubmit={onAdd} noValidate>
        <label htmlFor={`${baseId}-add`} className="field-label">
          {t("settings.ai.models.add")}
        </label>
        <div className="flex flex-wrap gap-2">
          <Input
            id={`${baseId}-add`}
            className="min-w-0 flex-1 basis-56"
            aria-invalid={addError ? true : undefined}
            aria-describedby={`${baseId}-add-hint${addError ? ` ${baseId}-add-error` : ""}`}
            spellCheck={false}
            autoComplete="off"
            maxLength={100}
            value={added}
            onChange={(event) => {
              setAdded(event.target.value);
            }}
          />
          <Button type="submit" variant="secondary" disabled={name === "" || Boolean(addError)}>
            <PlusIcon aria-hidden="true" />
            {t("settings.ai.models.addSubmit")}
          </Button>
        </div>
        <p id={`${baseId}-add-hint`} className="text-sm text-muted-foreground">
          {t("settings.ai.models.addHint")}
        </p>
        {addError ? (
          <p id={`${baseId}-add-error`} className="text-sm font-medium text-destructive">
            {addError}
          </p>
        ) : null}
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          loading={update.isPending}
          disabled={!valid || !changed}
          onClick={onSave}
        >
          {t("common.save")}
        </Button>
        <SavedHint shown={saved.shown} />
      </div>
    </>
  );
}

/** One price of a model, in US dollars per million tokens. */
function PriceField({
  label,
  short,
  value,
  invalid,
  onChange,
}: {
  label: string;
  short: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      {/* Short in sight; the full name, which holds the short one, says which model. */}
      <label htmlFor={id} className="field-label">
        {short}
      </label>
      <Input
        id={id}
        className="w-20"
        aria-label={label}
        inputMode="decimal"
        aria-invalid={invalid ? true : undefined}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}
