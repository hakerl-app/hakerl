import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { giveFocus } from "@/lib/give-focus";
import { useTask } from "./queries";
import type { Background } from "./task-location";
import { ComposerSlotContext } from "./composer-slot";
import { TaskView } from "./task-view";

interface TaskPanelProps {
  taskId: string;
  /** The page the task was opened from; it stays behind the panel and takes over on closing. */
  background: Background;
  /** Tells the name of the task, for the tab of the browser; null when the panel goes. */
  onTitle: (title: string | null) => void;
}

/**
 * A task as a panel at the right, over the page it was opened from (U1). The address is the
 * one of the task. Escape, the close button and a click beside the panel close it; the focus
 * goes back to the card or row that opened it. On a phone the panel fills the screen.
 */
export function TaskPanel({ taskId, background, onTitle }: TaskPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const task = useTask(taskId);
  const content = useRef<HTMLDivElement>(null);
  const [composerSlot, setComposerSlot] = useState<HTMLElement | null>(null);
  // What had the focus when the panel opened: the card or the row of the task.
  const [opener] = useState(() => document.activeElement);
  const title = task.data?.title;

  // The tab of the browser names the task while the panel is open. The header writes it.
  useEffect(() => {
    onTitle(title ?? null);
    return () => {
      onTitle(null);
    };
  }, [title, onTitle]);

  const close = () => {
    void navigate(background);
  };
  const returnFocus = () => {
    // The card or row may have been drawn anew meanwhile (a task that was checked off changes
    // its group): then the link to the task at its new place, else the page itself.
    const link = [...document.querySelectorAll<HTMLElement>("#main a[href]")].find(
      (entry) => entry.getAttribute("href") === `/tasks/${taskId}`,
    );
    const target =
      opener instanceof HTMLElement && opener.isConnected && opener !== document.body
        ? opener
        : (link ?? document.getElementById("main"));
    giveFocus(target);
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          data-testid="task-panel-backdrop"
          className="fixed inset-0 z-40 bg-black/40"
        />
        <Dialog.Content
          ref={content}
          aria-describedby={undefined}
          // The panel itself takes the focus: a screen reader names the task, and on a phone
          // no keyboard jumps up.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
          // A control that uses Escape itself (cancelling "Wirklich löschen", closing the list
          // of people in a comment) gets it first; the panel stays.
          // The messages of the app and the notice with "Rückgängig" lie outside the panel but
          // belong to what happens in it: a click on them does not close it (V52).
          onInteractOutside={(event) => {
            if (event.target instanceof Element && event.target.closest("[data-notices]")) {
              event.preventDefault();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (event.target instanceof Element && event.target.closest("[data-own-escape]")) {
              event.preventDefault();
            }
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-background pt-(--inset-top) pr-(--inset-right) pb-(--inset-bottom) shadow-float outline-none max-md:pl-(--inset-left) md:w-[min(37.5rem+var(--inset-right),calc(100vw-3rem-var(--inset-left)))]"
        >
          <Dialog.Title className="sr-only">{title ?? t("tasks.title")}</Dialog.Title>
          {/*
            The task scrolls in here. "relative": texts for screen readers are placed out of
            the flow and have to belong to this area.
          */}
          <div data-panel-scroll className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
            <ComposerSlotContext value={composerSlot}>
              <TaskView taskId={taskId} onClose={close} />
            </ComposerSlotContext>
          </div>
          {/*
            On a phone the field for a new comment stands here, below what scrolls (V39): it
            stays in sight and covers nothing.
          */}
          <div
            ref={setComposerSlot}
            data-composer
            className="shrink-0 border-t bg-background px-4 py-2 empty:hidden md:hidden"
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
