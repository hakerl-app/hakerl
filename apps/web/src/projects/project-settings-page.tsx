import {
  hasProjectRole,
  isProjectColor,
  PROJECT_COLORS,
  type ProjectDetails,
  type ProjectInfo,
  type ShareRole,
} from "@hakerl/shared";
import { ArrowLeftIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useParams } from "react-router";

import { ProjectAiSection } from "@/ai/project-ai";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { ColorDot, ColorSelect } from "@/components/color-select";
import { FormField } from "@/components/form-field";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { Select, type SelectOption } from "@/components/ui/select";
import { ProjectFolder } from "@/folders/project-folder";
import { usePageTitle } from "@/layout/page-title";
import { useSavedHint } from "@/lib/use-saved-hint";
import { colorName } from "@/tasks/label-colors";
import { NotFoundPage } from "@/routes/not-found";
import { Badge, Row, Section } from "@/routes/settings/section";

import { ArchiveNotice } from "./project-actions";
import { TeamsChannelSection } from "./teams-channel-section";
import {
  useActiveCustomers,
  useDirectory,
  useProject,
  useProjectArchive,
  useProjectMutations,
  useProjects,
  useTeams,
} from "./queries";
import { parentCandidates, parentOf } from "./project-tree";
import { useArchiveNotice } from "./use-archive-notice";
import { Radio } from "@/components/ui/checkbox";
import { ProjectButtonsSection } from "./project-buttons";
import { ProjectRulesSection } from "./project-rules";
import { ProjectFormSection } from "./project-form";
import { ProjectFieldsSection } from "./project-fields";

/**
 * The settings of a project or list (U4): its details, the folder the user keeps it in, who
 * it is shared with, and handing it over. Reached from the menu of the project; readers see
 * the details without anything to change.
 */
export function ProjectSettingsPage() {
  const { t } = useTranslation();
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  // The name of the project stands below the title: it says whose settings these are.
  // The browser tab names both, so that it differs from the settings of the app.
  const name = project.data?.name;
  usePageTitle(
    name === undefined ? undefined : t("projects.settings.title"),
    name ?? "",
    name === undefined ? undefined : `${t("projects.settings.title")} – ${name}`,
  );

  if (project.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!project.data) {
    // No access looks exactly like "does not exist".
    return <NotFoundPage text={t("projects.notFound")} />;
  }
  // The inbox has no details and no sharing: it lives on its own page (B3).
  if (project.data.kind === "INBOX") return <Navigate to="/inbox" replace />;
  return <SettingsContent key={project.data.id} project={project.data} />;
}

function SettingsContent({ project }: { project: ProjectDetails }) {
  const { t } = useTranslation();
  const roles: SelectOption<ShareRole>[] = [
    { value: "EDIT", label: t("projects.role.EDIT") },
    { value: "READ", label: t("projects.role.READ") },
  ];
  const { update, setShares, transfer } = useProjectMutations(project.id);
  // The name saves by itself (V11); its failure stands at its field, not above the page.
  const { update: rename } = useProjectMutations(project.id);
  // The place in the tree (C9): its failure stands at its field.
  const { update: reparent } = useProjectMutations(project.id);
  const allProjects = useProjects();
  const renamed = useSavedHint();
  const archive = useProjectArchive();
  const { box, restored, expectChange } = useArchiveNotice(project);
  const directory = useDirectory();
  const teams = useTeams();
  const customers = useActiveCustomers();
  const isOwner = project.role === "OWNER";
  const canEdit = hasProjectRole(project.role, "EDIT");
  const [name, setName] = useState(project.name);
  const [personId, setPersonId] = useState("");
  const [personRole, setPersonRole] = useState<ShareRole>("EDIT");
  const [teamId, setTeamId] = useState("");
  const [teamRole, setTeamRole] = useState<ShareRole>("EDIT");
  const [newOwner, setNewOwner] = useState("");
  const ids = {
    customer: useId(),
    color: useId(),
    parent: useId(),
    defaultRole: useId(),
    person: useId(),
    personRole: useId(),
    team: useId(),
    teamRole: useId(),
    owner: useId(),
  };

  /** Sends the whole list of shares with one entry changed, added or removed. */
  const saveShares = (change: { type: "user" | "team"; id: string; role: ShareRole | null }) => {
    const next = project.shares
      .filter((share) => !(share.type === change.type && share.id === change.id))
      .map((share) => ({ type: share.type, id: share.id, role: share.role }));
    if (change.role) next.push({ type: change.type, id: change.id, role: change.role });
    setShares.mutate({
      users: next.filter((s) => s.type === "user").map((s) => ({ userId: s.id, role: s.role })),
      teams: next.filter((s) => s.type === "team").map((s) => ({ teamId: s.id, role: s.role })),
    });
  };

  const sharedUserIds = new Set(project.shares.filter((s) => s.type === "user").map((s) => s.id));
  const sharedTeamIds = new Set(project.shares.filter((s) => s.type === "team").map((s) => s.id));
  const people =
    directory.data?.filter((p) => p.id !== project.owner.id && !sharedUserIds.has(p.id)) ?? [];
  const otherTeams = teams.data?.filter((team) => !sharedTeamIds.has(team.id)) ?? [];
  // An archived customer stays selected but cannot be chosen anew (spec 4.5).
  const customerOptions = [
    ...(project.customer && !customers.data?.some((c) => c.id === project.customer?.id)
      ? [project.customer]
      : []),
    ...(customers.data ?? []),
  ];
  const failure = update.error ?? setShares.error ?? transfer.error;

  /** Saves the name when the field is left or with Enter; an empty or unchanged one is not sent. */
  const saveName = () => {
    const wanted = name.trim();
    if (!wanted || wanted === project.name) {
      setName(project.name);
      return;
    }
    rename.mutate(
      { name: wanted },
      {
        onSuccess: renamed.flash,
        // The old value stands again; the reason is said at the field.
        onError: () => {
          setName(project.name);
        },
      },
    );
  };

  return (
    <div className="flex w-full max-w-160 flex-col gap-10">
      <Link
        to={`/projects/${project.id}`}
        className="flex min-h-11 items-center gap-2 self-start rounded-md font-medium text-secondary-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
        {t("tasks.backTo", { project: project.name })}
      </Link>
      <ArchiveNotice
        project={project}
        box={box}
        restored={restored}
        onChange={expectChange}
        archive={archive}
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />

      <Section title={t("projects.details")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <dt className="text-muted-foreground">{t("projects.kindLabel")}</dt>
          <dd>{t(`projects.kind.${project.kind}`)}</dd>
          {/* The owner sets the visibility under "Freigabe"; it is not named twice (V17). */}
          {isOwner ? null : (
            <>
              <dt className="text-muted-foreground">{t("projects.visibility")}</dt>
              <dd>
                <Badge tone={project.visibility === "PRIVATE" ? "accent" : "neutral"}>
                  {t(project.visibility === "PRIVATE" ? "projects.private" : "projects.team")}
                </Badge>
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">{t("projects.owner")}</dt>
          <dd>{project.owner.name}</dd>
          <dt className="text-muted-foreground">{t("projects.yourRole")}</dt>
          <dd>{t(`projects.role.${project.role}`)}</dd>
        </dl>
        {canEdit ? (
          <div className="flex max-w-md flex-col gap-4">
            {/* One field: it saves when it is left and with Enter (V11). No button. */}
            <form
              className="flex flex-col gap-1.5"
              noValidate
              onSubmit={(event: SyntheticEvent) => {
                event.preventDefault();
                saveName();
              }}
            >
              <FormField
                label={t("projects.name")}
                name="project-name"
                autoComplete="off"
                maxLength={120}
                error={rename.error ? errorMessage(t, rename.error) : undefined}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (rename.error) rename.reset();
                }}
                onBlur={saveName}
              />
              <SavedHint shown={renamed.shown} />
            </form>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.customer} className="field-label">
                {t("projects.customer")}
              </label>
              <Select
                id={ids.customer}
                value={project.customer?.id ?? ""}
                // Busy, not switched off: the focus stays on the select after a choice.
                busy={update.isPending}
                onValueChange={(value) => {
                  update.mutate({ customerId: value || null });
                }}
                options={[
                  { value: "", label: t("projects.noCustomer") },
                  ...customerOptions.map((entry) => ({
                    value: entry.id,
                    label:
                      entry.status === "ARCHIVED"
                        ? `${entry.name} (${t("settings.customers.archived")})`
                        : entry.name,
                  })),
                ]}
              />
            </div>
            {/* The colour of the project (C15): next to it its name always stands. */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.color} className="field-label">
                {t("projects.color")}
              </label>
              <ColorSelect
                id={ids.color}
                value={project.color ?? ""}
                busy={update.isPending}
                onValueChange={(value) => {
                  update.mutate({ color: isProjectColor(value) ? value : null });
                }}
                colors={PROJECT_COLORS}
                none={t("projects.noColor")}
              />
            </div>
            {isOwner ? (
              <ParentField
                id={ids.parent}
                project={project}
                projects={allProjects.data ?? []}
                mutation={reparent}
              />
            ) : null}
          </div>
        ) : (
          <>
            {project.customer ? (
              <p>
                {t("projects.customer")}: {project.customer.name}
              </p>
            ) : null}
            {project.color ? (
              <p>
                {t("projects.color")}:{" "}
                <span className="inline-flex items-center gap-1.5">
                  <ColorDot color={project.color} />
                  {colorName(project.color)}
                </span>
              </p>
            ) : null}
          </>
        )}
      </Section>

      {/* Own fields (A15): only a project with a board has them; editable while not archived. */}
      {project.kind === "PROJECT" ? (
        <ProjectFieldsSection projectId={project.id} canEdit={canEdit && !project.archivedAt} />
      ) : null}

      {/* Buttons (E4): steps for a task with one click; editable while not archived. */}
      <ProjectButtonsSection projectId={project.id} canEdit={canEdit && !project.archivedAt} />

      {/* Rules (E3): "Wenn … dann …" that act on their own; editable while not archived. */}
      <ProjectRulesSection projectId={project.id} canEdit={canEdit && !project.archivedAt} />

      {/* The form (E5): requests of anybody signed in become tasks; editable while not archived. */}
      <ProjectFormSection
        projectId={project.id}
        ownerName={project.owner.name}
        board={project.kind === "PROJECT"}
        canEdit={canEdit && !project.archivedAt}
      />

      {/* An archived project is off the menu; its folder waits for its return. */}
      {project.archivedAt ? null : (
        <Section title={t("folders.sectionTitle")} hint={t("folders.sectionHint")}>
          <ProjectFolder projectId={project.id} />
        </Section>
      )}

      <Section
        title={t("projects.sharing")}
        hint={t(isOwner ? "projects.sharingHint" : "projects.sharingReadOnly")}
      >
        {isOwner ? (
          <div className="flex max-w-md flex-col gap-4">
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 field-label">{t("projects.visibility")}</legend>
              {(["PRIVATE", "TEAM"] as const).map((value) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5">
                  <Radio
                    name="project-visibility"
                    checked={project.visibility === value}
                    disabled={update.isPending}
                    onChange={() => {
                      update.mutate({ visibility: value });
                    }}
                  />
                  {t(value === "PRIVATE" ? "projects.private" : "projects.team")}
                </label>
              ))}
            </fieldset>
            {project.visibility === "TEAM" ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={ids.defaultRole} className="field-label">
                  {t("projects.defaultRole")}
                </label>
                <Select
                  id={ids.defaultRole}
                  value={project.defaultRole}
                  busy={update.isPending}
                  onValueChange={(defaultRole) => {
                    update.mutate({ defaultRole });
                  }}
                  options={roles}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {/* The small heading of the system (design guide, "Klein"), as over the lists. */}
        <h3 className="font-sans text-xs font-semibold text-muted-foreground">
          {t("projects.shares")}
        </h3>
        {project.shares.length === 0 ? (
          <p className="text-muted-foreground">{t("projects.noShares")}</p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {project.shares.map((share) => (
            <Row key={`${share.type}-${share.id}`}>
              <span className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-2 font-medium">
                {share.name}
                {share.type === "team" ? <Badge>{t("projects.teamTag")}</Badge> : null}
              </span>
              {isOwner ? (
                <>
                  <Select
                    aria-label={t("projects.roleOf", { name: share.name })}
                    className="w-auto min-w-36"
                    value={share.role}
                    busy={setShares.isPending}
                    onValueChange={(role) => {
                      saveShares({ type: share.type, id: share.id, role });
                    }}
                    options={roles}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={t("projects.removeLabel", { name: share.name })}
                    disabled={setShares.isPending}
                    onClick={() => {
                      saveShares({ type: share.type, id: share.id, role: null });
                    }}
                  >
                    {t("projects.remove")}
                  </Button>
                </>
              ) : (
                <span>{t(`projects.role.${share.role}`)}</span>
              )}
            </Row>
          ))}
        </ul>

        {isOwner ? (
          <div className="flex flex-col gap-6">
            <fieldset className="flex flex-wrap items-end gap-2">
              <legend className="mb-1.5 field-label">{t("projects.addPerson")}</legend>
              <div className="flex min-w-40 flex-1 flex-col gap-1">
                <label htmlFor={ids.person} className="field-label">
                  {t("projects.person")}
                </label>
                <Select
                  id={ids.person}
                  value={personId || null}
                  placeholder={t("projects.choose")}
                  onValueChange={setPersonId}
                  options={people.map((person) => ({ value: person.id, label: person.name }))}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.personRole} className="field-label">
                  {t("projects.personRole")}
                </label>
                <Select
                  id={ids.personRole}
                  className="w-auto min-w-36"
                  value={personRole}
                  onValueChange={(role) => {
                    setPersonRole(role);
                  }}
                  options={roles}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={!personId || setShares.isPending}
                onClick={() => {
                  saveShares({ type: "user", id: personId, role: personRole });
                  setPersonId("");
                }}
              >
                {t("projects.add")}
              </Button>
            </fieldset>

            <fieldset className="flex flex-wrap items-end gap-2">
              <legend className="mb-1.5 field-label">{t("projects.addTeam")}</legend>
              <div className="flex min-w-40 flex-1 flex-col gap-1">
                <label htmlFor={ids.team} className="field-label">
                  {t("projects.teamShare")}
                </label>
                <Select
                  id={ids.team}
                  value={teamId || null}
                  placeholder={t("projects.choose")}
                  onValueChange={setTeamId}
                  options={otherTeams.map((team) => ({ value: team.id, label: team.name }))}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.teamRole} className="field-label">
                  {t("projects.teamRole")}
                </label>
                <Select
                  id={ids.teamRole}
                  className="w-auto min-w-36"
                  value={teamRole}
                  onValueChange={(role) => {
                    setTeamRole(role);
                  }}
                  options={roles}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={!teamId || setShares.isPending}
                onClick={() => {
                  saveShares({ type: "team", id: teamId, role: teamRole });
                  setTeamId("");
                }}
              >
                {t("projects.add")}
              </Button>
            </fieldset>

            <fieldset className="flex flex-wrap items-end gap-2">
              <legend className="mb-1 field-label">{t("projects.transfer")}</legend>
              <p className="w-full text-sm text-muted-foreground">{t("projects.transferHint")}</p>
              <div className="flex min-w-40 flex-1 flex-col gap-1">
                <label htmlFor={ids.owner} className="field-label">
                  {t("projects.newOwner")}
                </label>
                <Select
                  id={ids.owner}
                  value={newOwner || null}
                  placeholder={t("projects.choose")}
                  onValueChange={setNewOwner}
                  options={(directory.data ?? [])
                    .filter((person) => person.id !== project.owner.id)
                    .map((person) => ({ value: person.id, label: person.name }))}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={!newOwner || transfer.isPending}
                onClick={() => {
                  transfer.mutate(newOwner);
                  setNewOwner("");
                }}
              >
                {t("projects.transferSubmit")}
              </Button>
            </fieldset>
          </div>
        ) : null}
      </Section>

      {/* An archived project is read-only: its AI switch is not offered. */}
      {project.archivedAt ? null : <ProjectAiSection projectId={project.id} />}
      {/* The Teams channel (D10): for who may edit; never for the inbox or the archive. */}
      {project.archivedAt || project.kind === "INBOX" || !canEdit ? null : (
        <TeamsChannelSection project={project} />
      )}
    </div>
  );
}

/**
 * The project this one lies under (C9): for the owner, a choice among the projects with a
 * board the owner may change and that have room for it. The server checks it again.
 */
function ParentField({
  id,
  project,
  projects,
  mutation,
}: {
  id: string;
  project: ProjectDetails;
  projects: readonly ProjectInfo[];
  mutation: ReturnType<typeof useProjectMutations>["update"];
}) {
  const { t } = useTranslation();
  const hintId = useId();
  const current = parentOf(projects, project);
  const candidates = parentCandidates(projects, project);
  const options = [
    { value: "", label: t("projects.noParent") },
    ...(current && !candidates.some((entry) => entry.id === current.id) ? [current] : []),
    ...candidates,
  ].map((entry) => ("id" in entry ? { value: entry.id, label: entry.name } : entry));
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {t("projects.parent")}
      </label>
      <Select
        id={id}
        value={current?.id ?? ""}
        aria-describedby={hintId}
        busy={mutation.isPending}
        // "Keines" shown here may still be a parent for others: one the owner no longer sees,
        // or one in the archive. Choosing it again brings the project to the top for all.
        reselect={current === undefined}
        onValueChange={(value) => {
          mutation.mutate({ parentId: value || null });
        }}
        options={options}
      />
      {mutation.error ? (
        <FormError message={errorMessage(t, mutation.error)} />
      ) : (
        <p id={hintId} className="text-sm text-muted-foreground">
          {t("projects.parentHint")}
        </p>
      )}
    </div>
  );
}
