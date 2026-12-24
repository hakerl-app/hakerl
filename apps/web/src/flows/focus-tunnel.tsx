import { hasProjectRole, type ProjectRole, type TaskSummary } from "@hakerl/shared";
import { CheckIcon, PauseIcon, PlayIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Check, Segmented } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { createNoise } from "@/effects/noise";
import { errorMessage } from "@/auth/error-message";
import { useEffects } from "@/effects/use-effects";
import { useNotify } from "@/layout/shell-context";
import { useSound } from "@/effects/use-sound";
import { useSubtaskMutations, useTask, useUpdateTask } from "@/tasks/queries";
import { useCheck } from "@/tasks/use-check";

import {
  clock,
  FOCUS_LENGTHS,
  type FocusLength,
  isRunning,
  newTimer,
  phaseLength,
  settle,
  timeLeft,
  toggleTimer,
  withLength,
} from "./focus-timer";
import { FullScreen } from "./full-screen";

/** A task in the tunnel, with the user's role in its project. */
export type FocusTask = TaskSummary & { role: ProjectRole };

interface FocusTunnelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The open tasks of "Mein Tag" in their order, or the one task it was started from. */
  tasks: readonly FocusTask[];
  returnFocus: () => void;
}

/** Elements whose own keys come first: the space bar and the arrows belong to them. */
const OWN_KEYS = 'input, textarea, [role="switch"], [role="radiogroup"]';

/**
 * The focus tunnel (B12): one task at a time, its checklist below it and a timer above. The
 * timer counts 25 minutes down (15 and 50 to choose), then a break of five; the space bar
 * starts and holds it. "Erledigt" ticks the task off and the next one comes, "Überspringen"
 * leaves it open; Ctrl+Enter and the arrow to the right do the same. A quiet noise can be
 * switched on in the tunnel; it ends with it.
 */
export function FocusTunnel({ open, onOpenChange, tasks, returnFocus }: FocusTunnelProps) {
  const { t } = useTranslation();
  const play = useSound();
  const { motion } = useEffects();
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(0);
  const [timer, setTimer] = useState(() => newTimer());
  const [now, setNow] = useState(() => Date.now());
  const [humming, setHumming] = useState(false);
  const [noise] = useState(() => createNoise());
  // The sound of the noise ends with the tunnel, and with it its audio context.
  useEffect(
    () => () => {
      noise.close();
    },
    [noise],
  );
  // Read in effects without making them run again: the window going to the background
  // switches effects off for a moment, and that must not move the focus.
  const motionNow = useRef(motion);
  useEffect(() => {
    motionNow.current = motion;
  });
  const latest = useRef(timer);
  const toggle = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const finish = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const lengthLabel = useId();

  const task = tasks[index] ?? null;
  const canCheck = task ? hasProjectRole(task.role, "EDIT") : false;
  const running = isRunning(timer);
  const left = timeLeft(timer, now);

  useEffect(() => {
    latest.current = timer;
  });

  // The clock is looked at four times a second while the timer runs. What it shows comes
  // from the clock, so a window in the background is right again at once.
  useEffect(() => {
    if (!running) return;
    const look = () => {
      const at = Date.now();
      const { timer: next, ended } = settle(latest.current, at);
      if (ended) {
        latest.current = next;
        setTimer(next);
        play("bell");
      }
      setNow(at);
    };
    const id = window.setInterval(look, 250);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", look);
    };
  }, [running, play]);

  // The noise follows its switch, pauses while the window is hidden and ends with the tunnel.
  useEffect(() => {
    if (!humming) return;
    noise.start();
    const hold = () => {
      noise.hold(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", hold);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      noise.stop();
    };
  }, [humming, noise]);

  // The next task slides in from the right; it does not wait for the one before.
  useLayoutEffect(() => {
    if (!task) {
      finish.current?.focus();
      return;
    }
    if (index === 0) return;
    // Back to the timer: the space bar starts and holds it, Ctrl+Enter and the arrow go on.
    toggle.current?.focus();
    const element = card.current;
    if (!motionNow.current || !element || typeof element.animate !== "function") return;
    element.animate(
      [
        { opacity: 0, transform: "translateX(48px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [index, task]);

  const startOrHold = () => {
    const at = Date.now();
    setTimer((current) => toggleTimer(current, at));
    setNow(at);
  };
  const next = () => {
    setIndex((current) => current + 1);
  };
  const ticked = () => {
    setDone((count) => count + 1);
    next();
  };
  /** The tick did not reach the server, or was taken back: it does not count. */
  const unticked = () => {
    setDone((count) => Math.max(0, count - 1));
  };
  const skip = () => {
    if (task) next();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!task) return;
    // Ctrl+Enter belongs to "Erledigt" (TunnelDone).
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const own = event.target instanceof Element && event.target.closest(OWN_KEYS) !== null;
    if (own) return;
    // Another button keeps its own space bar; the one of the timer is the timer anyway.
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (event.key === " " && button && button !== toggle.current) return;
    // A key held down does not skip task after task.
    if (event.repeat) {
      if (event.key === " " || event.key === "ArrowRight") event.preventDefault();
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      startOrHold();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      skip();
    }
  };

  const total = tasks.length;
  const sub = task
    ? total > 1
      ? t("focus.of", { place: index + 1, count: total })
      : t("focus.one")
    : t("tidy.finished");
  const fraction = 1 - left / phaseLength(timer);

  return (
    <FullScreen
      open={open}
      onOpenChange={onOpenChange}
      title={t("focus.title")}
      sub={sub}
      onKeyDown={onKeyDown}
      initialFocus={task ? toggle : finish}
      returnFocus={returnFocus}
      tools={
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <span aria-hidden="true">{t("focus.noise")}</span>
          <Switch aria-label={t("focus.noise")} checked={humming} onCheckedChange={setHumming} />
        </span>
      }
    >
      {task ? (
        <div className="flex w-[min(560px,100%)] flex-col items-center gap-3.5">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t(timer.phase === "focus" ? "focus.focus" : "focus.break")}
          </p>
          <p
            role="timer"
            aria-live="off"
            className="font-heading text-clock font-semibold tracking-tight tabular-nums"
          >
            {clock(left)}
          </p>
          <div className="h-1 w-60 overflow-hidden rounded-full bg-well">
            <span
              className={`block h-full origin-left rounded-full bg-primary ${motion ? "transition-transform duration-250 ease-linear" : ""}`}
              style={{ transform: `scaleX(${String(Math.min(1, Math.max(0, fraction)))})` }}
            />
          </div>
          <div className="mt-0.5 mb-2.5 flex flex-wrap items-center justify-center gap-2">
            <Button ref={toggle} type="button" variant="secondary" onClick={startOrHold}>
              {running ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
              {t(running ? "focus.hold" : "focus.start")}
            </Button>
            <span id={lengthLabel} className="sr-only">
              {t("focus.minutes")}
            </span>
            <Segmented
              name="fokus-minuten"
              aria-labelledby={lengthLabel}
              value={String(timer.length)}
              onValueChange={(value) => {
                setTimer((current) => withLength(current, Number(value) as FocusLength));
                setNow(Date.now());
              }}
              options={FOCUS_LENGTHS.map((length) => ({
                value: String(length),
                label: t("focus.length", { count: length }),
              }))}
            />
          </div>
          <TunnelTask key={task.id} task={task} canCheck={canCheck} cardRef={card} />
          <div className="flex flex-wrap justify-center gap-2">
            <Button ref={skipButton} type="button" variant="secondary" onClick={skip}>
              {t("focus.skip")}
            </Button>
            {canCheck ? (
              <TunnelDone
                key={task.id}
                task={task}
                buttonRef={doneButton}
                onDone={ticked}
                onUndone={unticked}
              />
            ) : null}
          </div>
          <p className="flex flex-wrap items-center justify-center gap-x-4.5 gap-y-1.5 text-sm text-muted-foreground">
            <span>{t("focus.keys.space")}</span>
            {canCheck ? <span>{t("focus.keys.done")}</span> : null}
            <span>{t("focus.keys.skip")}</span>
          </p>
        </div>
      ) : (
        <EmptyState
          icon={CheckIcon}
          title={done > 0 ? t("focus.doneCount", { count: done }) : t("focus.nothingDone")}
          text={t("focus.end")}
          action={
            <Button
              ref={finish}
              type="button"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t("focus.finish")}
            </Button>
          }
        />
      )}
    </FullScreen>
  );
}

/**
 * "Erledigt" for the task in the tunnel, and Ctrl+Enter. Each task has its own way to the
 * server: the next one can be ticked off while the answer for the one before is on its way.
 */
function TunnelDone({
  task,
  buttonRef,
  onDone,
  onUndone,
}: {
  task: FocusTask;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onDone: () => void;
  /** The tick failed or was taken back with "Rückgängig". */
  onUndone: () => void;
}) {
  const { t } = useTranslation();
  const notify = useNotify();
  const update = useUpdateTask(task.id);
  const check = useCheck(update);
  const tick = () => {
    if (update.isPending) return;
    check(task, true, {
      // The tunnel has gone on: the reason stands as a message of the app.
      failed: (error) => {
        notify(t("focus.failed", { title: task.title, reason: errorMessage(t, error) }));
        onUndone();
      },
      undone: onUndone,
    });
    onDone();
  };
  const latest = useRef(tick);
  useEffect(() => {
    latest.current = tick;
  });
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
      event.preventDefault();
      // A key held down does not tick task after task.
      if (event.repeat) return;
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <Button ref={buttonRef} type="button" onClick={tick}>
      <CheckIcon aria-hidden="true" />
      {t("focus.done")}
    </Button>
  );
}

/** The task in the tunnel: title, the start of the description and its checklist to tick. */
function TunnelTask({
  task,
  canCheck,
  cardRef,
}: {
  task: FocusTask;
  canCheck: boolean;
  cardRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const details = useTask(task.id);
  const { update } = useSubtaskMutations(task.id);
  const subtasks = details.data?.subtasks ?? [];
  const description = details.data?.description.trim() ?? "";
  return (
    <article
      ref={cardRef}
      aria-label={task.title}
      className="w-full rounded-xl bg-card px-6 py-5.5 shadow-card inset-ring inset-ring-border"
    >
      <h2 className="font-heading text-xl font-semibold break-words">{task.title}</h2>
      {description ? (
        <p className="mt-2 line-clamp-3 break-words text-muted-foreground">{description}</p>
      ) : null}
      {subtasks.length > 0 ? (
        <ul className="mt-3 flex flex-col">
          {subtasks.map((subtask) => (
            <li key={subtask.id} className="flex items-center gap-1">
              <Check
                className="m-3 ml-0"
                aria-label={t("tasks.subtasks.doneLabel", { title: subtask.title })}
                checked={
                  update.isPending &&
                  update.variables.id === subtask.id &&
                  typeof update.variables.changes.done === "boolean"
                    ? update.variables.changes.done
                    : subtask.done
                }
                disabled={!canCheck}
                aria-disabled={update.isPending || undefined}
                onChange={(event) => {
                  if (update.isPending) return;
                  update.mutate({ id: subtask.id, changes: { done: event.target.checked } });
                }}
              />
              <span
                className={
                  subtask.done ? "break-words text-muted-foreground line-through" : "break-words"
                }
              >
                {subtask.title}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}
