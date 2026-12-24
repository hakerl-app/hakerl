import {
  type AttachmentInfo,
  attachmentContentType,
  isCoverSource,
  type TaskDetails,
} from "@hakerl/shared";
import { ImageIcon, LinkIcon, PaperclipIcon, UploadIcon, XIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFocusSwap } from "@/lib/use-focus-swap";
import { isTextField } from "@/lib/text-field";

import { CoverError } from "./cover-image";
import { formatBytes } from "./format-bytes";
import { useAttachmentLimits, useAttachmentMutations } from "./queries";

const MB = 1024 * 1024;
/** Extension for a picture from the clipboard, which has a type but often no useful name. */
const PASTED_EXTENSION: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

const fileUrl = (attachment: AttachmentInfo) => `/api/attachments/${attachment.id}/file`;

/** Host of a link for display, e.g. "wiki.example.com". */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** What an attachment shows and where a click on it leads. */
function AttachmentLink({ attachment }: { attachment: AttachmentInfo }) {
  const { t, i18n } = useTranslation();
  // The basis makes the buttons wrap below the name on narrow screens instead of squeezing it.
  const className =
    "flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-3 rounded-md font-medium";
  const size =
    attachment.size === null ? null : (
      <span className="shrink-0 text-sm font-normal text-muted-foreground">
        {formatBytes(attachment.size, i18n.language)}
      </span>
    );
  const newTab = <span className="sr-only"> ({t("tasks.attachments.newTab")})</span>;

  if (attachment.kind === "LINK") {
    return (
      <a
        href={attachment.url ?? ""}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        <LinkIcon aria-hidden="true" className="size-4.5 shrink-0" />
        <span className="min-w-0 name-wrap">
          <span className="sr-only">{t("tasks.attachments.openLink")} </span>
          {attachment.name}
        </span>
        {attachment.name === attachment.url ? null : (
          <span className="shrink-0 text-sm font-normal text-muted-foreground">
            {hostOf(attachment.url ?? "")}
          </span>
        )}
        {newTab}
      </a>
    );
  }
  if (attachment.image) {
    return (
      <a href={fileUrl(attachment)} target="_blank" rel="noopener noreferrer" className={className}>
        <img
          src={fileUrl(attachment)}
          alt=""
          loading="lazy"
          className="size-12 shrink-0 rounded-md border bg-muted object-cover"
        />
        <span className="min-w-0 name-wrap">
          <span className="sr-only">{t("tasks.attachments.openImage")} </span>
          {attachment.name}
        </span>
        {size}
        {newTab}
      </a>
    );
  }
  return (
    <a href={fileUrl(attachment)} download={attachment.name} className={className}>
      <PaperclipIcon aria-hidden="true" className="size-4.5 shrink-0" />
      <span className="min-w-0 name-wrap">
        <span className="sr-only">{t("tasks.attachments.download")} </span>
        {attachment.name}
      </span>
      {size}
    </a>
  );
}

/** Files and links of a task (A10): upload, paste a picture, add a link, remove. */
export function Attachments({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const limits = useAttachmentLimits();
  const { upload, addLink, remove, cover } = useAttachmentMutations(task.id);
  /** One line per file that could not be uploaded. */
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  // The form for a link is closed until it is asked for (U12); the focus goes into it and
  // back to the button.
  const [linking, setLinking] = useState(false);
  const linkOpener = useRef<HTMLButtonElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  useFocusSwap(linking, urlField, linkOpener);
  const maxBytes = limits.data?.maxBytes;

  /**
   * Uploads one file after the other; a file the server would refuse anyway is not sent.
   * Every file that fails is named with its reason, and the remaining files are still tried.
   */
  const uploadAll = async (files: readonly File[]) => {
    const failed: string[] = [];
    const fail = (file: File, reason: string) => {
      failed.push(reason.startsWith(file.name) ? reason : `${file.name}: ${reason}`);
      setProblems([...failed]);
    };
    setProblems([]);
    for (const file of files) {
      if (!attachmentContentType(file.name)) {
        fail(file, t("tasks.attachments.typeNotAllowed", { name: file.name }));
      } else if (maxBytes !== undefined && file.size > maxBytes) {
        fail(
          file,
          t("tasks.attachments.tooLarge", { name: file.name, max: Math.floor(maxBytes / MB) }),
        );
      } else {
        await upload.mutateAsync(file).catch((error: unknown) => {
          fail(file, errorMessage(t, error));
        });
      }
    }
  };

  // "Bilder einfügen": a picture in the clipboard becomes an attachment, wherever the focus is.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const pictures = [...(event.clipboardData?.files ?? [])].filter((file) =>
      Object.hasOwn(PASTED_EXTENSION, file.type),
    );
    if (pictures.length === 0) return;
    // Office programs put text and a picture of it into the clipboard at once. In a text
    // field the text is what is meant: the paste goes its normal way.
    if (isTextField(event.target) && event.clipboardData?.types.includes("text/plain")) return;
    event.preventDefault();
    const stamp = new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "medium",
      timeStyle: "medium",
    })
      .format(new Date())
      .replaceAll(":", "-");
    void uploadAll(
      pictures.map((file, index) => {
        const name = `${t("tasks.attachments.pastedName", { date: stamp })}${index ? ` ${index + 1}` : ""}`;
        return new File([file], `${name}.${PASTED_EXTENSION[file.type] ?? "png"}`, {
          type: file.type,
        });
      }),
    );
  });
  useEffect(() => {
    if (!canEdit) return;
    const listener = (event: ClipboardEvent) => {
      onPaste(event);
    };
    document.addEventListener("paste", listener);
    return () => {
      document.removeEventListener("paste", listener);
    };
  }, [canEdit]);

  const onAddLink = (event: SyntheticEvent) => {
    event.preventDefault();
    const address = url.trim();
    if (!address) return;
    addLink.mutate(
      {
        // "wiki.example.com/seite" is meant as a web address.
        url: /^https?:\/\//i.test(address) ? address : `https://${address}`,
        ...(title.trim() ? { title: title.trim() } : {}),
      },
      {
        onSuccess: () => {
          setUrl("");
          setTitle("");
          setLinking(false);
        },
      },
    );
  };

  const failure = addLink.error ?? remove.error ?? cover.error;

  return (
    <div className="flex flex-col gap-3">
      <FormError
        message={
          problems.length > 0
            ? problems.join("\n")
            : failure instanceof CoverError
              ? t("tasks.attachments.coverFailed")
              : failure
                ? errorMessage(t, failure)
                : null
        }
      />
      {task.attachments.length === 0 ? (
        canEdit ? null : (
          <p className="text-muted-foreground">{t("tasks.attachments.none")}</p>
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {task.attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card p-2 pl-3"
            >
              <AttachmentLink attachment={attachment} />
              {attachment.cover ? (
                // The cover of the card (C15), in words.
                <span className="text-sm font-medium text-muted-foreground">
                  {t("tasks.attachments.cover")}
                </span>
              ) : null}
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {attachment.kind === "FILE" && isCoverSource(attachment.contentType) ? (
                    // A second press takes the cover off again.
                    <Button
                      type="button"
                      variant="icon"
                      aria-label={t("tasks.attachments.asCover", { name: attachment.name })}
                      aria-pressed={attachment.cover === true}
                      loading={cover.isPending && cover.variables.id === attachment.id}
                      className="aria-pressed:bg-secondary aria-pressed:text-secondary-foreground"
                      onClick={() => {
                        // One change of the cover at a time; the focus stays on the button.
                        if (cover.isPending) return;
                        cover.mutate({ id: attachment.id, on: attachment.cover !== true });
                      }}
                    >
                      <ImageIcon aria-hidden="true" />
                    </Button>
                  ) : null}
                  <ConfirmAction
                    variant="icon"
                    label={t("tasks.attachments.deleteLabel", { name: attachment.name })}
                    confirmLabel={t("common.confirmDelete")}
                    pending={remove.isPending}
                    onConfirm={() => {
                      remove.mutate(attachment.id);
                    }}
                  >
                    <XIcon aria-hidden="true" />
                  </ConfirmAction>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canEdit ? (
        <>
          {upload.isPending ? <p role="status">{t("tasks.attachments.uploading")}</p> : null}
          <Button
            asChild
            variant="secondary"
            className="cursor-pointer self-start has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent)"
          >
            <label>
              <UploadIcon aria-hidden="true" />
              {t("tasks.attachments.upload")}
              <input
                type="file"
                multiple
                className="sr-only"
                accept={limits.data?.extensions.map((extension) => `.${extension}`).join(",")}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  // Empty the field, so that the same file can be chosen again.
                  event.target.value = "";
                  void uploadAll(files);
                }}
              />
            </label>
          </Button>
          {maxBytes === undefined ? null : (
            <p className="text-sm text-muted-foreground">
              {t("tasks.attachments.hint", { max: Math.floor(maxBytes / MB) })}
            </p>
          )}
          {linking ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={onAddLink}>
              <Input
                ref={urlField}
                type="text"
                inputMode="url"
                aria-label={t("tasks.attachments.linkUrl")}
                placeholder="https://"
                className="min-w-48 flex-1"
                maxLength={2000}
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                }}
              />
              <Input
                aria-label={t("tasks.attachments.linkTitle")}
                placeholder={t("tasks.attachments.linkTitle")}
                className="min-w-40 flex-1"
                maxLength={200}
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
              <Button type="submit" variant="secondary" disabled={addLink.isPending || !url.trim()}>
                {t("tasks.attachments.addLink")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setLinking(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            </form>
          ) : (
            <Button
              ref={linkOpener}
              type="button"
              variant="secondary"
              className="self-start"
              onClick={() => {
                setLinking(true);
              }}
            >
              <LinkIcon aria-hidden="true" />
              {t("tasks.attachments.addLink")}
            </Button>
          )}
        </>
      ) : null}
    </div>
  );
}
