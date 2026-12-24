import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogActions, DialogClose } from "@/components/ui/dialog";
import { useInbox, useProjects } from "@/projects/queries";

import { offlineState } from "./offline";
import type { OutboxEntry } from "./types";
import { useOffline } from "./use-offline";

const titleOf = (entry: OutboxEntry) => (entry.kind === "create" ? entry.body.title : entry.title);

/**
 * "Ausgang" (H2): what waits to be sent. What the server refused stands there with its reason
 * and what can be done about it; nothing is thrown away by itself.
 */
export function OutboxDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("offline.outbox.title")}
      description={t("offline.outbox.hint")}
    >
      <OutboxList />
      <DialogActions>
        <DialogClose>{t("common.close")}</DialogClose>
      </DialogActions>
    </Dialog>
  );
}

function OutboxList() {
  const { t } = useTranslation();
  const { entries } = useOffline();
  const projects = useProjects();
  const inbox = useInbox();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [asking, setAsking] = useState<OutboxEntry | null>(null);
  const run = (id: string, work: Promise<void> | undefined) => {
    setBusy(id);
    setError(null);
    (work ?? Promise.resolve())
      .catch((reason: unknown) => {
        setError(reason);
      })
      .finally(() => {
        setBusy(null);
      });
  };
  const layer = offlineState.layer();
  if (entries.length === 0) return <p>{t("offline.outbox.empty")}</p>;
  const what = (entry: OutboxEntry) => {
    if (entry.kind === "done")
      return t(entry.done ? "offline.outbox.done" : "offline.outbox.reopen");
    const project =
      inbox.data?.id === entry.projectId
        ? t("nav.inbox")
        : projects.data?.find((one) => one.id === entry.projectId)?.name;
    return project ? t("offline.outbox.create", { project }) : t("offline.outbox.createUnknown");
  };
  return (
    <>
      <FormError message={error ? errorMessage(t, error) : null} />
      <ul className="flex flex-col">
        {entries.map((entry) => {
          const title = titleOf(entry);
          return (
            <li key={entry.id} className="flex flex-col gap-1 border-b py-2.5 last:border-b-0">
              <span className="font-medium name-wrap">{title}</span>
              <span className="text-sm text-muted-foreground">{what(entry)}</span>
              {entry.problem ? (
                <>
                  <span className="text-sm text-destructive">
                    {t("offline.outbox.refused", {
                      reason: errorMessage(
                        t,
                        new ApiRequestError(
                          entry.problem.status,
                          entry.problem.code as ApiRequestError["code"],
                          "",
                        ),
                      ),
                    })}
                  </span>
                  <span className="flex flex-wrap gap-2 pt-1">
                    {entry.kind === "create" ? (
                      <Button
                        type="button"
                        variant="secondary"
                        loading={busy === entry.id}
                        aria-label={t("offline.outbox.toInboxLabel", { title })}
                        onClick={() => {
                          run(entry.id, layer?.toInbox(entry.id));
                        }}
                      >
                        {t("offline.outbox.toInbox")}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy !== null}
                      aria-label={t("offline.outbox.againLabel", { title })}
                      onClick={() => {
                        run(entry.id, layer?.again(entry.id));
                      }}
                    >
                      {t("offline.outbox.again")}
                    </Button>
                    <Button
                      type="button"
                      variant="plain"
                      tone="danger"
                      disabled={busy !== null}
                      aria-label={t("offline.outbox.discardLabel", { title })}
                      onClick={() => {
                        setAsking(entry);
                      }}
                    >
                      {t("offline.outbox.discard")}
                    </Button>
                  </span>
                </>
              ) : (
                <span className="text-sm text-muted-foreground">{t("offline.outbox.waiting")}</span>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
        title={t("offline.outbox.confirmTitle")}
        text={t("offline.outbox.confirmText", { title: asking ? titleOf(asking) : "" })}
        confirmLabel={t("offline.outbox.discard")}
        onConfirm={() => {
          if (asking) run(asking.id, layer?.discard(asking.id));
          setAsking(null);
        }}
      />
    </>
  );
}
