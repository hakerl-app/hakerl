import {
  THEME_BACKGROUNDS,
  THEME_BLURS,
  THEME_MODES,
  THEME_TEMPLATES,
  type ThemeMode,
  type ThemePreference,
  type ThemeTemplate,
} from "@hakerl/shared";
import { CheckIcon, type LucideIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useUpdateProfile } from "@/auth/auth";
import { useUser } from "@/auth/user-context";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { LanguageSwitch } from "@/components/language-switch";
import { RadioTile, Segmented } from "@/components/ui/checkbox";
import { SwitchRow } from "@/components/ui/switch";
import { useEffects } from "@/effects/use-effects";
import i18n from "@/i18n";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { BlurredScene } from "@/theme/backdrop";
import { useTheme } from "@/theme/theme-context";

import { Group, PageHead } from "./section";

const MODE_ICONS: Record<ThemeMode, LucideIcon> = {
  system: MonitorIcon,
  light: SunIcon,
  dark: MoonIcon,
};

/** Translated template name; a template without a translation shows its name from the tokens. */
function useTemplateName(): (template: ThemeTemplate) => string {
  const { t } = useTranslation();
  return (template) => {
    const key = `templates.${template.id}`;
    return i18n.exists(key) ? t(key as "templates.stahlblau") : template.name;
  };
}

/**
 * Einstellungen → Darstellung (J1, J2): mode as a triple choice, colour templates and the
 * pictures behind the pages (V72) as tiles. All are native radio groups, so arrow keys, Space and screen readers work without extra code.
 * A change applies immediately.
 */
export function AppearancePage() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const templateName = useTemplateName();
  const updateProfile = useUpdateProfile();

  /** Applies the change at once and stores it in the user's account. */
  const choose = (patch: Partial<ThemePreference>) => {
    const next = { ...theme, ...patch };
    setTheme(next);
    updateProfile.mutate({ theme: next });
  };

  return (
    <form
      // A container: on a phone held across the column is narrow, beside two navigations.
      className="@container flex flex-col gap-8"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <PageHead title={t("settings.appearance.title")} hint={t("settings.appearance.saved")} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 field-label">{t("language.label")}</legend>
        <LanguageSwitch full name="settings-language" className="max-w-md self-start" />
        <p className="text-muted-foreground">{t("language.hint")}</p>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 field-label">{t("settings.appearance.mode.legend")}</legend>
        <Segmented
          name="mode"
          className="max-w-md self-start"
          value={theme.mode}
          onValueChange={(mode) => {
            choose({ mode });
          }}
          options={THEME_MODES.map((mode) => {
            const Icon = MODE_ICONS[mode];
            return {
              value: mode,
              label: (
                <>
                  <Icon aria-hidden="true" className="hidden size-4 shrink-0 @xs:block" />
                  {t(`settings.appearance.mode.${mode}`)}
                </>
              ),
            };
          })}
        />
        <p className="text-muted-foreground">{t("settings.appearance.mode.hint")}</p>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 field-label">{t("settings.appearance.template.legend")}</legend>
        <div className="grid gap-3 @3xs:grid-cols-2 lg:grid-cols-3">
          {THEME_TEMPLATES.map((template) => {
            const selected = theme.template === template.id;
            return (
              // data-template makes this tile render with its own template colours.
              <RadioTile
                key={template.id}
                tile={{ "data-template": template.id }}
                className="min-h-22 flex-col justify-between gap-3"
                name="template"
                value={template.id}
                checked={selected}
                onChange={() => {
                  choose({ template: template.id });
                }}
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-primary" />
                  <span className="min-w-0 flex-1 name-wrap font-medium">
                    {templateName(template)}
                  </span>
                  {selected ? (
                    <>
                      <CheckIcon aria-hidden="true" className="size-4.5 shrink-0 text-primary" />
                      <span className="sr-only">{t("settings.appearance.template.selected")}</span>
                    </>
                  ) : null}
                </span>
                <span aria-hidden="true" className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md bg-primary px-2.5 py-1 font-semibold text-primary-foreground">
                    {t("settings.appearance.template.previewButton")}
                  </span>
                  <span className="rounded-full bg-secondary px-2.5 py-1 font-semibold text-secondary-foreground">
                    {t("settings.appearance.template.previewChip")}
                  </span>
                </span>
              </RadioTile>
            );
          })}
        </div>
        <p className="text-muted-foreground">{t("settings.appearance.template.hint")}</p>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 field-label">{t("settings.appearance.background.legend")}</legend>
        <div className="grid gap-3 @3xs:grid-cols-2 lg:grid-cols-3">
          {THEME_BACKGROUNDS.map((background) => {
            const selected = theme.background === background;
            return (
              <RadioTile
                key={background}
                className="flex-col gap-2 p-2"
                name="background"
                value={background}
                checked={selected}
                onChange={() => {
                  choose({ background });
                }}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none block aspect-[8/5] w-full overflow-hidden rounded-md border bg-background"
                >
                  <BlurredScene background={background} blur={theme.blur} size="tile" />
                </span>
                <span className="flex min-h-6 items-center gap-2 px-1">
                  <span className="min-w-0 flex-1 name-wrap font-medium">
                    {t(`settings.appearance.background.${background}`)}
                  </span>
                  {selected ? (
                    <>
                      <CheckIcon aria-hidden="true" className="size-4.5 shrink-0 text-primary" />
                      <span className="sr-only">{t("settings.appearance.template.selected")}</span>
                    </>
                  ) : null}
                </span>
              </RadioTile>
            );
          })}
        </div>
        <p className="text-muted-foreground">{t("settings.appearance.background.hint")}</p>
      </fieldset>

      {/* Without a picture there is nothing to blur. */}
      {theme.background === "none" ? null : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 field-label">{t("settings.appearance.blur.legend")}</legend>
          <Segmented
            name="blur"
            className="max-w-md self-start"
            value={theme.blur}
            onValueChange={(blur) => {
              choose({ blur });
            }}
            options={THEME_BLURS.map((blur) => ({
              value: blur,
              label: t(`settings.appearance.blur.${blur}`),
            }))}
          />
          <p className="text-muted-foreground">{t("settings.appearance.blur.hint")}</p>
        </fieldset>
      )}

      <EffectsSection />

      <FormError message={updateProfile.error ? errorMessage(t, updateProfile.error) : null} />
    </form>
  );
}

/**
 * The switches "Bewegung und Effekte" and "Töne" (J6). They apply at once and for all devices
 * of the user. While the device asks for less motion, the effects stay off: the switch shows
 * that and says why.
 */
function EffectsSection() {
  const { t } = useTranslation();
  const user = useUser();
  const update = useUpdateProfile();
  const { reducedByDevice } = useEffects();
  const motion = usePendingChoice(user.effectsEnabled);
  const sounds = usePendingChoice(user.soundsEnabled);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 field-label">{t("settings.appearance.effects.legend")}</legend>
      <Group>
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.appearance.effects.motion")}
          description={t(
            reducedByDevice
              ? "settings.appearance.effects.reduced"
              : "settings.appearance.effects.motionHint",
          )}
          checked={motion.value && !reducedByDevice}
          disabled={reducedByDevice}
          onCheckedChange={(next) => {
            update.mutate({ effectsEnabled: next }, { onSettled: motion.choose(next) });
          }}
        />
        <SwitchRow
          rowClassName="min-h-16 px-4 py-2"
          label={t("settings.appearance.effects.sounds")}
          description={t("settings.appearance.effects.soundsHint")}
          checked={sounds.value}
          onCheckedChange={(next) => {
            update.mutate({ soundsEnabled: next }, { onSettled: sounds.choose(next) });
          }}
        />
      </Group>
    </fieldset>
  );
}
