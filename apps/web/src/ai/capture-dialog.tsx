import {
  AI_IMAGE_LONG_EDGE,
  AI_IMAGE_MAX_BYTES,
  AI_IMAGE_TYPES,
  AI_TASKS_TEXT_MAX,
  type AiRefine,
  type AiTaskDrafts,
  type CreatedFromDrafts,
  type CreateTasksFromDraftsRequest,
  hasProjectRole,
  TASK_PRIORITIES,
  type TaskPriority,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ImageIcon, MicIcon, MicOffIcon, SparklesIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import {
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useActiveCustomers, useProjects } from "@/projects/queries";

import { arrivedTitles } from "./arrived-titles";
import { useAiStatus } from "./queries";
import { RefineBar } from "./refine-bar";
import { useAiCall } from "./use-ai-call";

/** Stands for the inbox in the choice of the target. */
const INBOX = "";

interface CaptureDialogProps {
  onClose: () => void;
  /** The project or list that is open behind the dialog, if any: the suggested target. */
  openProjectId?: string | undefined;
  /** A picture that was pasted on the page and opened the dialog (K13). */
  image?: File | null;
}

/** The browser's speech recognition, where it has one (it has two names). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
        resultIndex: number;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
function recognitionClass(): (new () => Recognition) | null {
  const scope = window as unknown as Record<string, unknown>;
  const found = scope["SpeechRecognition"] ?? scope["webkitSpeechRecognition"];
  return typeof found === "function" ? (found as new () => Recognition) : null;
}

/**
 * A picture as the AI gets it (K13): at most 1568 px at the long edge, made smaller in the
 * browser; PNG stays PNG, the others become JPEG. Where the browser cannot draw it, it goes
 * as it is: the server checks type and size anyway.
 */
async function prepareImage(file: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = AI_IMAGE_LONG_EDGE / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob(
        (blob) => {
          resolve(blob ?? file);
        },
        type,
        0.9,
      );
    });
  } catch {
    return file;
  }
}

/** The picture in the dialog, with what to show of it. */
interface Picture {
  blob: Blob;
  url: string | null;
  name: string;
}

/**
 * "Aufgaben aus Text oder Bild" (K12, K13): the user pastes a text, types it, dictates it,
 * or gives a picture; "Aufgaben erkennen" sends it, and only then. The tasks that come back
 * can be edited and left out; "3 Aufgaben anlegen" creates the chosen ones where "Wohin"
 * says: the inbox, or from a board its project.
 */
export function CaptureDialog({ onClose, openProjectId, image }: CaptureDialogProps) {
  const { t, i18n } = useTranslation();
  const status = useAiStatus();
  const projects = useProjects();
  const call = useAiCall<AiTaskDrafts>();
  const [chosen, setChosen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [picture, setPicture] = useState<Picture | null>(null);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [created, setCreated] = useState<{ count: number; target: string } | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const targetId = useId();
  const textId = useId();
  const noticeId = useId();

  const imagesAllowed = status.data?.images ?? false;
  const voiceAllowed = (status.data?.voice ?? false) && recognitionClass() !== null;
  const targets = (projects.data ?? []).filter((project) => hasProjectRole(project.role, "EDIT"));
  const nameOf = (id: string) => targets.find((project) => project.id === id)?.name;
  const suggested = openProjectId !== undefined && nameOf(openProjectId) ? openProjectId : INBOX;
  const wanted = chosen ?? suggested;
  const target = wanted === INBOX || nameOf(wanted) ? wanted : INBOX;
  const targetName = target === INBOX ? t("nav.inbox") : (nameOf(target) ?? "");

  const take = async (file: File | Blob, name = "") => {
    setPictureProblem(null);
    if (!imagesAllowed) {
      setPictureProblem(t("errors.aiImagesOff"));
      return;
    }
    if (!(AI_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setPictureProblem(t("capture.imageType"));
      return;
    }
    const ready = await prepareImage(file);
    if (ready.size > AI_IMAGE_MAX_BYTES) {
      setPictureProblem(t("capture.imageTooLarge"));
      return;
    }
    const url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(ready) : null;
    setPicture({ blob: ready, url, name });
  };
  // A picture that opened the dialog is taken at once; nothing is sent yet.
  const given = useRef(image ?? null);
  useEffect(() => {
    const file = given.current;
    given.current = null;
    if (file && status.data) void take(file, file.name);
    // Only once, when the state of the AI is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.data]);
  // The preview goes with the picture.
  useEffect(
    () => () => {
      if (picture?.url && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(picture.url);
      }
    },
    [picture],
  );
  // Takes the focus after "Nachschärfen" (K9): the drafts give way while the AI writes anew.
  const content = useRef<HTMLDivElement>(null);
  // Dictation ends with the dialog.
  useEffect(
    () => () => {
      recognition.current?.stop();
    },
    [],
  );

  const dictate = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Make = recognitionClass();
    if (!Make) return;
    const listen = new Make();
    listen.lang = i18n.language.startsWith("en") ? "en-GB" : "de-DE";
    listen.continuous = true;
    listen.interimResults = false;
    listen.onresult = (event) => {
      let said = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) said += result[0]?.transcript ?? "";
      }
      if (said.trim()) {
        setText(
          (current) => `${current}${current && !current.endsWith(" ") ? " " : ""}${said.trim()}`,
        );
      }
    };
    listen.onend = () => {
      setListening(false);
    };
    listen.onerror = () => {
      setListening(false);
    };
    recognition.current = listen;
    setListening(true);
    listen.start();
  };

  /** Finds the tasks; with `refine` once more from the same text, with a wish (K9). */
  const start = (refine: AiRefine | null = null) => {
    recognition.current?.stop();
    setCreated(null);
    if (picture) {
      const query = target === INBOX ? "" : `?projectId=${target}`;
      call.start(`/ai/tasks-from-image${query}`, picture.blob);
    } else if (text.trim()) {
      call.start("/ai/tasks-from-text", {
        text: text.trim(),
        projectId: target || null,
        ...(refine ? { refine } : {}),
      });
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const file = [...event.clipboardData.files].find((entry) => entry.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void take(file, file.name);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const file = [...event.dataTransfer.files].find((entry) => entry.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void take(file, file.name);
  };

  const blocked = status.data?.blockedBy;
  const limit = blocked === "BUDGET" || blocked === "DAILY_LIMIT" ? blocked : null;
  const running = call.state.status === "running";

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          ref={content}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
          onPaste={onPaste}
          onDragOver={(event) => {
            if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
          }}
          onDrop={onDrop}
          className="fixed top-[6vh] left-1/2 z-50 flex max-h-[88vh] w-[min(40rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-4 overflow-y-auto rounded-xl border bg-card p-5 text-foreground"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-heading text-lg font-semibold">
                {t("capture.title")}
              </Dialog.Title>
              <Dialog.Description className="text-muted-foreground">
                {imagesAllowed ? t("capture.hintImages") : t("capture.hint")}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="icon" aria-label={t("common.close")}>
                <XIcon aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>

          <div className="flex min-w-40 flex-col gap-1">
            <label htmlFor={targetId} className="field-label">
              {t("quickAdd.target")}
            </label>
            <Select
              id={targetId}
              className="sm:max-w-80"
              value={target}
              onValueChange={setChosen}
              options={[
                { value: INBOX, label: t("nav.inbox") },
                ...targets.map((project) => ({ value: project.id, label: project.name })),
              ]}
            />
          </div>

          {call.state.status === "done" ? (
            <DraftsEditor
              key={JSON.stringify(call.state.result)}
              drafts={call.state.result}
              target={target}
              targetName={targetName}
              onCreated={(count) => {
                setCreated({ count, target });
                setText("");
                setPicture(null);
                call.reset();
                field.current?.focus();
              }}
              onDiscard={() => {
                call.reset();
              }}
              refine={
                // Not for a picture (K13): that is sent once.
                picture ? null : (
                  <RefineBar
                    previous={call.state.result}
                    onRefine={(refine) => {
                      start(refine);
                      content.current?.focus();
                    }}
                  />
                )
              }
            />
          ) : (
            <form
              className="flex flex-col gap-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!running) start();
              }}
            >
              {picture ? (
                <div className="flex items-center gap-3 rounded-lg bg-well p-2">
                  {picture.url ? (
                    <img
                      src={picture.url}
                      alt={t("capture.imageAlt")}
                      className="size-16 shrink-0 rounded-md object-cover"
                    />
                  ) : (
                    <ImageIcon
                      aria-hidden="true"
                      className="size-6 shrink-0 text-muted-foreground"
                    />
                  )}
                  <p className="min-w-0 flex-1 break-words">
                    {picture.name || t("capture.imagePasted")}
                  </p>
                  <Button
                    type="button"
                    variant="plain"
                    tone="danger"
                    onClick={() => {
                      setPicture(null);
                      field.current?.focus();
                    }}
                  >
                    {t("capture.imageRemove")}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <label htmlFor={textId} className="field-label">
                    {t("capture.text")}
                  </label>
                  <textarea
                    ref={field}
                    id={textId}
                    className="field field-area w-full"
                    rows={8}
                    maxLength={AI_TASKS_TEXT_MAX}
                    placeholder={t("capture.placeholder")}
                    value={text}
                    onChange={(event) => {
                      setText(event.target.value);
                    }}
                  />
                </div>
              )}
              <FormError message={pictureProblem} />
              <div className="flex flex-wrap items-center gap-2">
                {voiceAllowed && !picture ? (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-pressed={listening}
                    onClick={dictate}
                  >
                    {listening ? <MicOffIcon aria-hidden="true" /> : <MicIcon aria-hidden="true" />}
                    {listening ? t("capture.dictateStop") : t("capture.dictate")}
                  </Button>
                ) : null}
                {imagesAllowed && !picture ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        fileInput.current?.click();
                      }}
                    >
                      <ImageIcon aria-hidden="true" />
                      {t("capture.chooseImage")}
                    </Button>
                    <input
                      ref={fileInput}
                      type="file"
                      accept={AI_IMAGE_TYPES.join(",")}
                      aria-label={t("capture.chooseImage")}
                      className="sr-only"
                      tabIndex={-1}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void take(file, file.name);
                      }}
                    />
                  </>
                ) : null}
              </div>
              {limit ? (
                <p>{t(`ai.blocked.${limit}`)}</p>
              ) : (
                <div className="flex flex-col gap-1">
                  <div>
                    <Button
                      type="submit"
                      aria-describedby={noticeId}
                      disabled={!picture && !text.trim()}
                      loading={running}
                    >
                      <SparklesIcon aria-hidden="true" />
                      {t("capture.find")}
                    </Button>
                  </div>
                  <p id={noticeId} className="text-sm text-muted-foreground">
                    {picture ? t("capture.noticeImage") : t("ai.notice")}
                  </p>
                </div>
              )}
              {running ? (
                <div className="flex flex-col gap-2">
                  <p role="status" className="text-muted-foreground">
                    {t("ai.working")}
                  </p>
                  <ol className="list-decimal pl-5">
                    {arrivedTitles(call.state.status === "running" ? call.state.text : "").map(
                      (title, index) => (
                        // While the answer is written the list only grows at its end.
                        <li key={index} className="break-words">
                          {title}
                        </li>
                      ),
                    )}
                  </ol>
                  <div>
                    <Button type="button" variant="secondary" onClick={call.reset}>
                      {t("ai.cancel")}
                    </Button>
                  </div>
                </div>
              ) : null}
              {call.state.status === "failed" ? (
                <FormError message={errorMessage(t, call.state.error)} />
              ) : null}
            </form>
          )}

          <div className={created ? "flex flex-wrap items-center gap-x-3" : "sr-only"}>
            <p role="status">
              {created
                ? t("capture.created", {
                    count: created.count,
                    name:
                      created.target === INBOX ? t("nav.inbox") : (nameOf(created.target) ?? ""),
                  })
                : ""}
            </p>
            {created ? (
              <Link
                to={created.target === INBOX ? "/inbox" : `/projects/${created.target}`}
                className="flex min-h-11 items-center rounded-md font-medium text-secondary-foreground underline"
                onClick={onClose}
              >
                {t("quickAdd.toTarget")}
              </Link>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface Draft {
  keep: boolean;
  title: string;
  description: string;
  customerId: string;
  due: string;
  priority: TaskPriority;
}

/** No customer, in the choice of the customer. */
const NO_CUSTOMER = "";

/** The tasks the AI found, to edit and to choose from; "3 Aufgaben anlegen" creates them. */
function DraftsEditor({
  drafts,
  target,
  targetName,
  onCreated,
  onDiscard,
  refine,
}: {
  drafts: AiTaskDrafts;
  target: string;
  targetName: string;
  onCreated: (count: number) => void;
  onDiscard: () => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9), for drafts from a text. */
  refine: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const customers = useActiveCustomers();
  const [rows, setRows] = useState<Draft[]>(() =>
    drafts.aufgaben.map((task) => ({
      keep: true,
      title: task.titel,
      description: task.beschreibung,
      customerId: task.kunde?.id ?? NO_CUSTOMER,
      due: task.faellig ?? "",
      priority: task.prioritaet,
    })),
  );
  const create = useMutation({
    mutationFn: (body: CreateTasksFromDraftsRequest) =>
      api<CreatedFromDrafts>("/ai/tasks-from/apply", { method: "POST", body }),
    onSuccess: () =>
      Promise.all(
        [["board"], ["views"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
  const kept = rows.filter((row) => row.keep && row.title.trim() !== "");
  const set = (index: number, change: Partial<Draft>) => {
    setRows((current) =>
      current.map((row, place) => (place === index ? { ...row, ...change } : row)),
    );
  };
  const customerOptions = [
    { value: NO_CUSTOMER, label: t("capture.noCustomer") },
    ...(customers.data ?? []).map((customer) => ({ value: customer.id, label: customer.name })),
  ];

  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status">{t("capture.none")}</p>
        <div>
          <Button type="button" variant="secondary" onClick={onDiscard}>
            {t("capture.again")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (kept.length === 0 || create.isPending) return;
        create.mutate(
          {
            projectId: target || null,
            tasks: kept.map((row) => ({
              title: row.title.trim(),
              description: row.description,
              customerId: row.customerId || null,
              due: row.due || null,
              priority: row.priority,
            })),
          },
          {
            onSuccess: (done) => {
              onCreated(done.count);
            },
          },
        );
      }}
    >
      <p role="status" className="text-muted-foreground">
        {t("capture.found", { count: rows.length, name: targetName })}
      </p>
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => {
          const number = index + 1;
          return (
            <li key={index} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label={t("capture.keep", { number })}
                  checked={row.keep}
                  onChange={(event) => {
                    set(index, { keep: event.target.checked });
                  }}
                />
                <Input
                  aria-label={t("capture.taskTitle", { number })}
                  className="min-w-0 flex-1"
                  disabled={!row.keep}
                  maxLength={300}
                  value={row.title}
                  onChange={(event) => {
                    set(index, { title: event.target.value });
                  }}
                />
              </div>
              <textarea
                aria-label={t("capture.taskDescription", { number })}
                className="field field-area w-full"
                rows={2}
                disabled={!row.keep}
                maxLength={4000}
                value={row.description}
                onChange={(event) => {
                  set(index, { description: event.target.value });
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Select
                  aria-label={t("capture.taskCustomer", { number })}
                  className="w-auto min-w-40"
                  disabled={!row.keep}
                  value={row.customerId}
                  onValueChange={(customerId) => {
                    set(index, { customerId });
                  }}
                  options={customerOptions}
                />
                <DateField
                  aria-label={t("capture.taskDue", { number })}
                  className="w-auto min-w-44"
                  disabled={!row.keep}
                  value={row.due}
                  onChange={(due) => {
                    set(index, { due });
                  }}
                />
                <Select
                  aria-label={t("capture.taskPriority", { number })}
                  className="w-auto min-w-32"
                  disabled={!row.keep}
                  value={row.priority}
                  onValueChange={(priority) => {
                    set(index, { priority });
                  }}
                  options={TASK_PRIORITIES.map((priority) => ({
                    value: priority,
                    label: t(`tasks.priority.${priority}`),
                  }))}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {refine}
      <FormError message={create.error ? errorMessage(t, create.error) : null} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={kept.length === 0} loading={create.isPending}>
          {t("capture.create", { count: kept.length })}
        </Button>
        <Button type="button" variant="secondary" onClick={onDiscard}>
          {t("ai.discard")}
        </Button>
      </div>
    </form>
  );
}
