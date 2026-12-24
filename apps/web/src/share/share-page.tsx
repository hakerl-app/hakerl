import {
  hasProjectRole,
  languageOf,
  parseQuickEntry,
  taskFromShare,
  timeInZone,
} from "@hakerl/shared";
import { ClipboardListIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { useToday } from "@/lib/use-today";
import { useProjects } from "@/projects/queries";
import { entryBody } from "@/tasks/quick-parse";
import { QuickParts } from "@/tasks/quick-parts";
import { useQuickAdd } from "@/tasks/queries";

import { dropShare, readShare } from "./share-store";

/** Stands for the inbox in the choice of the target. */
const INBOX = "";

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "missing" }
  | { readonly status: "ready"; readonly title: string; readonly description: string | null };

/**
 * „Neue Aufgabe“ with what another app shared (H3): the title in the field, the rest as the
 * description below it. Text from elsewhere names no project and no person: it neither moves
 * the task nor makes anybody responsible. Day and priority only with „Angaben erkennen“.
 */
function ShareDialog({
  shared,
  onDone,
}: {
  shared: { title: string; description: string | null };
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const today = useToday();
  const add = useQuickAdd();
  const projects = useProjects();
  const [title, setTitle] = useState(shared.title);
  const [description, setDescription] = useState(shared.description);
  const [recognize, setRecognize] = useState(false);
  const [keep, setKeep] = useState<string[]>([]);
  const [target, setTarget] = useState(INBOX);
  const field = useRef<HTMLInputElement>(null);
  const targetId = useId();
  const descriptionId = useId();
  const targets = (projects.data ?? []).filter(
    (project) => project.kind !== "INBOX" && hasProjectRole(project.role, "EDIT"),
  );
  // No "#Projekt" and no "@Person": the lists to look them up in stay empty.
  const entry = recognize
    ? parseQuickEntry(title, {
        language: languageOf(i18n.language),
        today,
        now: timeInZone(new Date(), user.timezone),
        projects: [],
        people: [],
        keep,
      })
    : { title, due: null, projectId: null, assigneeIds: [], priority: null, parts: [] };
  const create = () => {
    if (!title.trim() || add.isPending) return;
    const { assigneeIds: _nobody, ...body } = entryBody(entry);
    add.mutate(
      {
        ...body,
        projectId: target === INBOX ? null : target,
        ...(description ? { description } : {}),
      },
      { onSuccess: onDone },
    );
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onDone();
      }}
      title={t("share.dialogTitle")}
      submitLabel={t("share.submit")}
      onSubmit={create}
      pending={add.isPending}
      disabled={!title.trim()}
      error={add.error ? errorMessage(t, add.error) : null}
      initialFocus={field}
    >
      <Input
        ref={field}
        aria-label={t("quickAdd.label")}
        maxLength={300}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      {recognize ? (
        <QuickParts
          entry={entry}
          onDismiss={(part) => {
            setKeep((current) => [...current, part.text]);
            field.current?.focus();
          }}
        />
      ) : null}
      <SwitchRow
        label={t("share.recognize")}
        description={t("share.recognizeHelp")}
        checked={recognize}
        onCheckedChange={setRecognize}
      />
      {description ? (
        <div role="group" aria-labelledby={descriptionId} className="flex flex-col gap-1">
          <span id={descriptionId} className="field-label">
            {t("share.description")}
          </span>
          <p className="line-clamp-3 rounded-lg bg-well px-3 py-2 text-sm break-words whitespace-pre-line">
            {description}
          </p>
          <div className="-mx-2">
            <Button
              type="button"
              variant="plain"
              tone="danger"
              aria-label={t("share.removeDescription")}
              onClick={() => {
                setDescription(null);
                field.current?.focus();
              }}
            >
              {t("share.remove")}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <label htmlFor={targetId} className="field-label">
          {t("quickAdd.target")}
        </label>
        <Select
          id={targetId}
          value={target}
          onValueChange={setTarget}
          options={[
            { value: INBOX, label: t("nav.inbox") },
            ...targets.map((project) => ({ value: project.id, label: project.name })),
          ]}
        />
      </div>
    </FormDialog>
  );
}

/**
 * The page a share lands on (H3, plan step 15): /share?id=… with the id the
 * service worker kept the share under. Nothing becomes a task without the user's „Anlegen“;
 * afterwards, and after „Abbrechen“, the share is gone and the inbox shows.
 */
export function SharePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const id = params.get("id") ?? "";
  const [loaded, setLoaded] = useState<Loaded>(id ? { status: "loading" } : { status: "missing" });
  useEffect(() => {
    if (!id) return;
    let gone = false;
    void readShare(id).then((input) => {
      if (gone) return;
      setLoaded(input ? { status: "ready", ...taskFromShare(input) } : { status: "missing" });
    });
    return () => {
      gone = true;
    };
  }, [id]);
  const done = () => {
    void dropShare(id).then(() => navigate("/inbox"));
  };
  if (loaded.status === "loading") return <p role="status">{t("common.loading")}</p>;
  if (loaded.status === "missing") {
    return (
      <EmptyState
        icon={ClipboardListIcon}
        title={t("share.emptyTitle")}
        text={t("share.emptyText")}
        action={
          <Button asChild variant="secondary">
            <Link to="/inbox">{t("share.toInbox")}</Link>
          </Button>
        }
      />
    );
  }
  return <ShareDialog shared={loaded} onDone={done} />;
}
