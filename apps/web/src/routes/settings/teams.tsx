import type { AdminUser, CreateTeamRequest, TeamInfo, UpdateTeamRequest } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, PlusIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { Popup } from "@/components/ui/popup";
import { useFieldErrors } from "@/lib/use-field-errors";

import { USERS_KEY } from "./query-keys";
import { Group, GroupRow, PageHead } from "./section";

const TEAMS_KEY = ["teams"] as const;

/**
 * Einstellungen → Teams (D1, admins only). The list comes first (V12): a team is created in
 * a dialog and renamed right in its row; its members are chosen in a popup at the row, and
 * deleting stands in the menu of the row.
 */
export function TeamsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<TeamInfo | null>(null);
  // The menu the question was opened from: the focus goes back there on "Abbrechen".
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const askedFrom = useRef<string | null>(null);

  const teams = useQuery({ queryKey: TEAMS_KEY, queryFn: () => api<TeamInfo[]>("/teams") });
  const users = useQuery({ queryKey: USERS_KEY, queryFn: () => api<AdminUser[]>("/users") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateTeamRequest }) =>
      api<TeamInfo>(`/teams/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  // Names change in their row; how that went is said there (V11), not above the page.
  const rename = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateTeamRequest }) =>
      api<TeamInfo>(`/teams/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<undefined>(`/teams/${id}`, { method: "DELETE" }),
    onSettled: refresh,
  });
  const failure = teams.error ?? users.error ?? update.error ?? remove.error;
  // The button at the top: where the focus goes when its row or the empty list is gone.
  const createButton = useRef<HTMLButtonElement>(null);
  const open = () => {
    setCreating(true);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title={t("settings.teams.title")}
        hint={teams.data ? t("settings.teams.count", { count: teams.data.length }) : undefined}
        action={
          <Button ref={createButton} type="button" onClick={open}>
            <PlusIcon aria-hidden="true" />
            {t("settings.teams.create")}
          </Button>
        }
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {teams.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {teams.data?.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          level={3}
          title={t("settings.teams.emptyTitle")}
          text={t("settings.teams.empty")}
          action={
            <Button type="button" variant="secondary" onClick={open}>
              <PlusIcon aria-hidden="true" />
              {t("settings.teams.create")}
            </Button>
          }
        />
      ) : null}
      {teams.data && teams.data.length > 0 ? (
        <Group as="ul" label={t("settings.teams.title")}>
          {teams.data.map((team) => (
            <GroupRow as="li" key={team.id}>
              <div className="flex min-w-0 flex-1 basis-48 items-center">
                <InlineName
                  value={team.name}
                  maxLength={80}
                  label={t("settings.renameLabel", { name: team.name })}
                  fieldLabel={t("settings.nameOf", { name: team.name })}
                  onSave={(name) => rename.mutateAsync({ id: team.id, changes: { name } })}
                />
              </div>
              <div className="ml-auto flex items-center gap-1">
                <Members
                  team={team}
                  users={users.data ?? []}
                  busy={update.isPending}
                  onChange={(memberIds) => {
                    update.mutate({ id: team.id, changes: { memberIds } });
                  }}
                />
                <RowMenu
                  ref={(button) => {
                    if (button) menus.current.set(team.id, button);
                    else menus.current.delete(team.id);
                  }}
                  label={t("settings.menuOf", { name: team.name })}
                  entries={[
                    {
                      label: t("common.delete"),
                      icon: Trash2Icon,
                      danger: true,
                      handsOn: true,
                      onSelect: () => {
                        askedFrom.current = team.id;
                        setDeleting(team);
                      },
                    },
                  ]}
                />
              </div>
            </GroupRow>
          ))}
        </Group>
      ) : null}
      <CreateTeamDialog
        // The empty list and its button are gone once the first entry is there.
        returnFocus={() => createButton.current}
        open={creating}
        onOpenChange={setCreating}
        onCreated={() => {
          void refresh();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t("settings.teams.deleteTitle", { name: deleting?.name ?? "" })}
        text={t("settings.teams.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        returnFocus={() => menus.current.get(askedFrom.current ?? "") ?? createButton.current}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSettled: () => {
              setDeleting(null);
            },
          });
        }}
      />
    </div>
  );
}

/** The members of a team: the number in the row, and behind it the people to tick. */
function Members({
  team,
  users,
  busy,
  onChange,
}: {
  team: TeamInfo;
  users: readonly AdminUser[];
  busy: boolean;
  onChange: (memberIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const memberIds = new Set(team.members.map((member) => member.id));
  return (
    <Popup
      open={open}
      onOpenChange={setOpen}
      label={t("settings.teams.membersOf", { name: team.name })}
      align="end"
      className="max-h-96 md:w-72"
      trigger={
        <Button
          type="button"
          variant="plain"
          tone="quiet"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${t("settings.teams.membersOf", { name: team.name })}: ${t(
            "settings.teams.memberCount",
            { count: team.members.length },
          )}`}
        >
          {t("settings.teams.memberCount", { count: team.members.length })}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      }
    >
      <fieldset className="flex flex-col">
        <legend className="px-2 pt-1 pb-0.5 field-label">
          {t("settings.teams.membersOf", { name: team.name })}
        </legend>
        {users.map((user) => (
          <label
            key={user.id}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 hover:bg-well"
          >
            <Checkbox
              checked={memberIds.has(user.id)}
              onChange={(event) => {
                // The box stays usable while a change is on its way, so the keyboard focus
                // stays; a second change waits for the first.
                if (busy) return;
                const next = new Set(memberIds);
                if (event.target.checked) next.add(user.id);
                else next.delete(user.id);
                onChange([...next]);
              }}
            />
            <span className="min-w-0 name-wrap">{user.name}</span>
          </label>
        ))}
      </fieldset>
    </Popup>
  );
}

/** The dialog for a new team: its name. The members are chosen in the list afterwards. */
function CreateTeamDialog({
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
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const create = useMutation({
    mutationFn: (body: CreateTeamRequest) => api<TeamInfo>("/teams", { method: "POST", body }),
  });
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName("");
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
      title={t("settings.teams.create")}
      description={t("settings.teams.createHint")}
      submitLabel={t("settings.teams.create")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        if (!check({ name: !name.trim() && t("validation.name") })) return;
        create.mutate(
          { name, memberIds: [] },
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
        label={t("settings.teams.teamName")}
        name="new-team-name"
        autoComplete="off"
        required
        maxLength={80}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
    </FormDialog>
  );
}
