import { type ProjectDetails, setTeamsChannelSchema, type TeamsChannelInfo } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SyntheticEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { useSavedHint } from "@/lib/use-saved-hint";
import { Group, GroupRow, Section } from "@/routes/settings/section";

const keyOf = (projectId: string) => ["projects", projectId, "teams"] as const;

/**
 * "Teams-Kanal" in the settings of a project (D10). The owner sets the address of a Teams
 * workflow, tests and removes it; who may edit sees whether there is one. The address itself
 * never comes back from the server.
 */
export function TeamsChannelSection({ project }: { project: ProjectDetails }) {
  const { t, i18n } = useTranslation();
  const owner = project.role === "OWNER";
  const queryClient = useQueryClient();
  const key = keyOf(project.id);
  const info = useQuery({
    queryKey: key,
    queryFn: () => api<TeamsChannelInfo>(`/projects/${project.id}/teams`),
  });
  const saved = useSavedHint();
  const onSuccess = (next: TeamsChannelInfo) => {
    queryClient.setQueryData(key, next);
    // The section in the notifications lists the own projects with a channel.
    void queryClient.invalidateQueries({ queryKey: ["notifications", "settings"] });
  };
  const save = useMutation({
    mutationFn: (url: string) =>
      api<TeamsChannelInfo>(`/projects/${project.id}/teams`, { method: "PUT", body: { url } }),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: () => api<TeamsChannelInfo>(`/projects/${project.id}/teams`, { method: "DELETE" }),
    onSuccess,
  });
  const test = useMutation({
    mutationFn: () => api<{ sent: true }>(`/projects/${project.id}/teams/test`, { method: "POST" }),
  });
  const [url, setUrl] = useState("");
  const [tried, setTried] = useState(false);
  const valid = setTeamsChannelSchema.safeParse({ url }).success;
  const store = () => {
    if (url.trim() === "") return;
    setTried(true);
    if (!valid) return;
    save.mutate(url.trim(), {
      onSuccess: () => {
        setUrl("");
        setTried(false);
        saved.flash();
      },
    });
  };
  const state = info.data;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const status = state?.configured
    ? owner
      ? t("projects.teams.storedOwner", {
          hint: state.hint ?? "",
          date: state.setAt ? date.format(new Date(state.setAt)) : "",
        })
      : t("projects.teams.stored")
    : t("projects.teams.none");
  const failure = save.error ?? remove.error;

  return (
    <Section title={t("projects.teams.title")} hint={t("projects.teams.hint")}>
      <FormError message={info.error ? errorMessage(t, info.error) : null} />
      {state ? (
        <>
          <Group>
            <GroupRow>
              <p role="status" className="min-w-0 flex-1 basis-48">
                {status}
              </p>
              {owner && state.configured ? (
                <div className="ml-auto flex flex-wrap items-center gap-1">
                  <Button
                    type="button"
                    variant="secondary"
                    loading={test.isPending}
                    onClick={() => {
                      test.mutate();
                    }}
                  >
                    {t("projects.teams.test")}
                  </Button>
                  <ConfirmAction
                    variant="plain"
                    label={t("projects.teams.remove")}
                    confirmLabel={t("projects.teams.removeConfirm")}
                    pending={remove.isPending}
                    onConfirm={() => {
                      remove.mutate();
                    }}
                  >
                    {t("projects.teams.removeShort")}
                  </ConfirmAction>
                </div>
              ) : null}
            </GroupRow>
          </Group>
          {owner ? (
            <>
              <p role="status" className="text-sm">
                {test.isSuccess ? t("projects.teams.testSent") : ""}
              </p>
              <FormError message={test.error ? errorMessage(t, test.error) : null} />
              <FormError message={failure ? errorMessage(t, failure) : null} />
              {/* One field: it saves when it is left and with Enter (V11). */}
              <form
                className="flex max-w-140 flex-col gap-1.5"
                noValidate
                onSubmit={(event: SyntheticEvent) => {
                  event.preventDefault();
                  store();
                }}
              >
                <FormField
                  label={t(state.configured ? "projects.teams.replace" : "projects.teams.url")}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  hint={t("projects.teams.urlHint")}
                  error={tried && !valid ? t("projects.teams.invalid") : undefined}
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setTried(false);
                    if (save.error) save.reset();
                  }}
                  onBlur={store}
                />
                <SavedHint shown={saved.shown} />
              </form>
            </>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}
