import type { OwnerlessProject } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useDirectory } from "@/projects/queries";

import { Row, PageHead } from "./section";

const OWNERLESS_KEY = ["admin", "ownerless-projects"] as const;

/**
 * Einstellungen → Projekte (admins only): the one thing an admin may do with other people's
 * projects (spec 4.1) – hand a project over while its owner's account is blocked.
 */
export function OwnerlessProjectsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const projects = useQuery({
    queryKey: OWNERLESS_KEY,
    queryFn: () => api<OwnerlessProject[]>("/admin/projects/ownerless"),
  });
  const people = useDirectory();
  const transfer = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }) =>
      api<OwnerlessProject>(`/admin/projects/${id}/owner`, { method: "POST", body: { userId } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: OWNERLESS_KEY }),
  });
  const failure = projects.error ?? people.error ?? transfer.error;

  return (
    <div className="flex flex-col gap-4">
      <PageHead title={t("settings.ownerless.heading")} hint={t("settings.ownerless.hint")} />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {projects.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {projects.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("settings.ownerless.empty")}</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {projects.data?.map((project) => (
          <Row key={project.id}>
            <div className="flex min-w-0 flex-1 basis-48 flex-col">
              <span className="font-medium">{project.name}</span>
              <span className="text-sm text-muted-foreground">
                {t("settings.ownerless.ownerOf", { name: project.owner.name })}
              </span>
            </div>
            <Select
              aria-label={t("settings.ownerless.newOwnerOf", { name: project.name })}
              className="w-auto min-w-44"
              value={chosen[project.id] ?? null}
              placeholder={t("projects.choose")}
              onValueChange={(person) => {
                setChosen((current) => ({ ...current, [project.id]: person }));
              }}
              options={(people.data ?? []).map((person) => ({
                value: person.id,
                label: person.name,
              }))}
            />
            <Button
              type="button"
              variant="secondary"
              aria-label={t("settings.ownerless.transferLabel", { name: project.name })}
              disabled={!chosen[project.id] || transfer.isPending}
              onClick={() => {
                const userId = chosen[project.id];
                if (userId) transfer.mutate({ id: project.id, userId });
              }}
            >
              {t("projects.transferSubmit")}
            </Button>
          </Row>
        ))}
      </ul>
    </div>
  );
}
