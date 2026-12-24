import type { AiRefine, AiShred, TaskDetails } from "@hakerl/shared";
import { SparklesIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { useAiStatus } from "./queries";
import { ScanLine } from "./scan-line";
import { ShredView } from "./shred-view";
import { useAiCall } from "./use-ai-call";

/**
 * "In Schritte zerlegen" below the checklist (V70): the same as "Schreddern" (K11) in the menu
 * "KI", offered where its answer goes. Only while the AI is on and may be asked; that the limit
 * is used up is said at the button "KI". The notice (K8) stands next to the button.
 */
export function SubtasksAi({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const status = useAiStatus(task.projectId);
  const shred = useAiCall<AiShred>();
  const [applied, setApplied] = useState(false);
  const [calls, setCalls] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  // The focus goes back to the button once the view of the steps has closed.
  const focusBack = useRef(false);
  useEffect(() => {
    if (!focusBack.current) return;
    focusBack.current = false;
    button.current?.focus();
  });
  const { state } = shred;
  if (!status.data?.available && state.status === "idle") return null;
  const start = (refine: AiRefine | null = null) => {
    setApplied(false);
    setCalls((count) => count + 1);
    shred.start(`/ai/tasks/${task.id}/shred`, refine ? { refine } : undefined);
  };
  return (
    <div ref={area} className="flex flex-col gap-3">
      {state.status === "idle" ? (
        <div className="-mx-2 flex flex-wrap items-center gap-x-2">
          <Button
            ref={button}
            type="button"
            variant="plain"
            aria-describedby={noticeId}
            onClick={() => {
              start();
            }}
          >
            <SparklesIcon aria-hidden="true" />
            {t("ai.shred.button")}
          </Button>
          <span id={noticeId} className="px-2 text-sm text-muted-foreground">
            {t("ai.notice")}
          </span>
        </div>
      ) : (
        <ShredView
          task={task}
          state={state}
          onRetry={() => {
            start();
          }}
          onRefine={start}
          onClose={(wasApplied) => {
            shred.reset();
            focusBack.current = true;
            setApplied(wasApplied);
          }}
        />
      )}
      {state.status === "running" ? <ScanLine key={calls} within={area} /> : null}
      <p role="status" className={applied ? "font-medium" : "sr-only"}>
        {applied ? t("ai.shred.applied") : ""}
      </p>
    </div>
  );
}
