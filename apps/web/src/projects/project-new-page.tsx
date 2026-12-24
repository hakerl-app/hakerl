import {
  type CreateProjectRequest,
  isProjectColor,
  PROJECT_COLORS,
  type ProjectVisibility,
} from "@hakerl/shared";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { ProjectDraft } from "@/ai/project-draft";
import { useAiStatus } from "@/ai/queries";
import { errorMessage } from "@/auth/error-message";
import { ColorSelect } from "@/components/color-select";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { RadioCard, Segmented } from "@/components/ui/checkbox";
import { useFolderMutations, useFolders } from "@/folders/queries";
import { useNotify } from "@/layout/shell-context";
import { useFieldErrors } from "@/lib/use-field-errors";
import { useProjectTemplates } from "@/templates/queries";

import { ProjectFromFile } from "./project-from-file";
import { ProjectFromTemplate } from "./project-from-template";

import { useActiveCustomers, useCreateProject } from "./queries";

type Kind = CreateProjectRequest["kind"];
/** By hand, with a draft of the AI, from a template, or from a file of Planner or Trello. */
type Way = "hand" | "ai" | "template" | "file";

/**
 * New project or list (B5): the kind, a name, visibility Privat or Team (D11) and optionally
 * a customer (C16). A list is a project without a board.
 */
export function ProjectNewPage({ kind: startKind = "PROJECT" }: { kind?: Kind }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateProject();
  const customers = useActiveCustomers();
  const customerId = useId();
  const [kind, setKind] = useState<Kind>(startKind);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  const [customer, setCustomer] = useState("");
  const [color, setColor] = useState("");
  const colorId = useId();
  // One form at a time (V17): by hand, or with a draft of the AI. The AI drafts projects with
  // a board, so the choice is there for a project only, and only while the AI can be used.
  // A draft that is open stays reachable whatever happens to the AI meanwhile.
  const ai = useAiStatus();
  const blockedBy = ai.data?.blockedBy;
  const aiOn = Boolean(ai.data) && blockedBy !== "OFF" && blockedBy !== "PROJECT_OFF";
  const [drafting, setDrafting] = useState(false);
  // From a template (E2): offered while the user sees one.
  const templates = useProjectTemplates();
  const withTemplates = (templates.data?.length ?? 0) > 0;
  // "?weg=datei" opens the import right away, e.g. from Einstellungen → Export (V62).
  const [params] = useSearchParams();
  const [chosen, setChosen] = useState<Way>(params.get("weg") === "datei" ? "file" : "hand");
  // The folder it goes into (V63): none, or the one whose menu led here ("?ordner=…").
  const folders = useFolders();
  const { place } = useFolderMutations();
  const notify = useNotify();
  const folderFieldId = useId();
  const fromAddress = params.get("ordner") ?? "";
  const [folder, setFolder] = useState(fromAddress);
  // Another folder's menu while the page is open: the address changes, and so does the field
  // (set while rendering, as React advises).
  const [addressSeen, setAddressSeen] = useState(fromAddress);
  if (fromAddress !== addressSeen) {
    setAddressSeen(fromAddress);
    setFolder(fromAddress);
  }
  const folderKnown = folders.data?.some((entry) => entry.id === folder) ?? false;
  const aiOffered = (aiOn && kind === "PROJECT") || drafting;
  const ways: Way[] = [
    "hand",
    ...(aiOffered ? (["ai"] as const) : []),
    ...(withTemplates ? (["template"] as const) : []),
    // From a file (F3): a plan or a board always becomes a project, never a list.
    ...(kind === "PROJECT" ? (["file"] as const) : []),
  ];
  const offered = ways.length > 1;
  const way = ways.includes(chosen) ? chosen : "hand";

  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!check({ name: !name.trim() && t("validation.name") })) return;
    create.mutate(
      {
        name,
        visibility,
        customerId: customer || null,
        kind,
        color: isProjectColor(color) ? color : null,
      },
      {
        onSuccess: (project) => {
          const open = () => void navigate(`/projects/${project.id}`);
          if (!folderKnown) {
            open();
            return;
          }
          // Into the chosen folder; should that fail, the project is there all the same, and
          // the reason stays on the page it leads to.
          place.mutate(
            { projectId: project.id, folderId: folder },
            {
              onError: (error) => {
                notify(errorMessage(t, error));
              },
              onSettled: open,
            },
          );
        },
      },
    );
  };

  const options = [
    { value: "PRIVATE", label: t("projects.private"), hint: t("projects.privateHint") },
    { value: "TEAM", label: t("projects.team"), hint: t("projects.teamHint") },
  ] as const;
  const kinds = [
    { value: "PROJECT", label: t("projects.kind.PROJECT"), hint: t("projects.kindHint.PROJECT") },
    { value: "LIST", label: t("projects.kind.LIST"), hint: t("projects.kindHint.LIST") },
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      {offered ? (
        <Segmented
          name="way"
          aria-label={t("projects.way.label")}
          className="self-start"
          value={way}
          onValueChange={setChosen}
          options={ways.map((value) => ({ value, label: t(`projects.way.${value}`) }))}
        />
      ) : null}
      {/* The other ways create without a folder (V63): said, not lost in silence. */}
      {way !== "hand" && folderKnown ? (
        <p className="max-w-140 text-sm text-muted-foreground">{t("folders.otherWays")}</p>
      ) : null}
      <form
        ref={form}
        className="flex max-w-140 flex-col gap-5"
        hidden={way !== "hand"}
        onSubmit={onSubmit}
        noValidate
      >
        <FormError message={create.error ? errorMessage(t, create.error) : null} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 field-label">{t("projects.kindLabel")}</legend>
          {kinds.map((option) => (
            <RadioCard
              key={option.value}
              name="kind"
              value={option.value}
              title={option.label}
              description={option.hint}
              checked={kind === option.value}
              onChange={() => {
                setKind(option.value);
              }}
            />
          ))}
        </fieldset>
        <FormField
          label={t(kind === "LIST" ? "projects.nameOfList" : "projects.name")}
          name="project-name"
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
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 field-label">{t("projects.visibility")}</legend>
          {options.map((option) => (
            <RadioCard
              key={option.value}
              name="visibility"
              value={option.value}
              title={option.label}
              description={option.hint}
              checked={visibility === option.value}
              onChange={() => {
                setVisibility(option.value);
              }}
            />
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={customerId} className="field-label">
            {t("projects.customer")}
          </label>
          <Select
            id={customerId}
            value={customer}
            onValueChange={setCustomer}
            options={[
              { value: "", label: t("projects.noCustomer") },
              ...(customers.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
        </div>
        {/* The folder in the user's menu (V63): only while there are folders to choose. */}
        {folders.data && folders.data.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={folderFieldId} className="field-label">
              {t("folders.field")}
            </label>
            <Select
              id={folderFieldId}
              value={folderKnown ? folder : ""}
              onValueChange={setFolder}
              options={[
                { value: "", label: t("folders.none") },
                ...folders.data.map((entry) => ({ value: entry.id, label: entry.name })),
              ]}
            />
          </div>
        ) : null}
        {/* The colour (C15): optional, none unless chosen. */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={colorId} className="field-label">
            {t("projects.color")}
          </label>
          <ColorSelect
            id={colorId}
            value={color}
            onValueChange={setColor}
            colors={PROJECT_COLORS}
            none={t("projects.noColor")}
          />
        </div>
        <Button type="submit" className="self-start" loading={create.isPending || place.isPending}>
          {t(kind === "LIST" ? "projects.createList" : "projects.create")}
        </Button>
      </form>
      {/*
        The other form stays on the page, out of sight: what was typed there is kept, also
        while "Liste" is chosen for a moment.
      */}
      {aiOn || drafting ? (
        <div hidden={way !== "ai" || !offered}>
          <ProjectDraft onOpenChange={setDrafting} />
        </div>
      ) : null}
      {/* Made when chosen: its fields would share their names with the form by hand. */}
      {templates.data && way === "template" ? (
        <ProjectFromTemplate templates={templates.data} />
      ) : null}
      {way === "file" ? <ProjectFromFile /> : null}
    </div>
  );
}
