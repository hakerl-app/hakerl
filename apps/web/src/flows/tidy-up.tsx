import {
  addDays,
  dateInZone,
  hasProjectRole,
  type ProjectRole,
  type TaskSummary,
  timeInZone,
} from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BuildingIcon,
  CheckIcon,
  FlagIcon,
  type LucideIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { useEffects } from "@/effects/use-effects";
import { useSound } from "@/effects/use-sound";
import { useNotify } from "@/layout/shell-context";
import { useOfferUndo } from "@/layout/undo-context";
import { DeadlineLabel } from "@/tasks/deadline-label";
import { DueLabel } from "@/tasks/due-label";
import { tidyStep, type TidyWay, useTask } from "@/tasks/queries";
import { useTaskLinkState } from "@/tasks/task-location";

import { FullScreen } from "./full-screen";

/** A task to sort, with the user's role in its project: it decides what may be done. */
export type TidyTask = TaskSummary & { role: ProjectRole };

/** Where the tasks come from: the inbox, or the overdue tasks of the user (B11). */
export type TidySource = "inbox" | "overdue";

/** The four ways in the order of the buttons, with key and symbol. */
const WAYS: readonly { way: TidyWay; key: string; icon: LucideIcon }[] = [
  { way: "left", key: "ArrowLeft", icon: ArrowLeftIcon },
  { way: "down", key: "ArrowDown", icon: ArrowDownIcon },
  { way: "up", key: "ArrowUp", icon: ArrowUpIcon },
  { way: "right", key: "ArrowRight", icon: ArrowRightIcon },
];

/** Where a card flies when it is sorted or skipped. */
const FLY: Record<TidyWay | "skip", string> = {
  left: "translate(-130%, 0) rotate(-14deg)",
  right: "translate(130%, 0) rotate(14deg)",
  down: "translate(0, 130%)",
  up: "translate(0, -10px)",
  skip: "translate(0, -48px) scale(0.92)",
};

/** How far a finger must move before the card is sorted on release. */
const SWIPE = 70;

/** A time of the tokens (V50) in milliseconds, e.g. "--dur-open". */
function duration(name: string): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return Number.parseFloat(value) || 220;
}

/** The way a swipe of dx, dy goes, or none while it is too short. */
function wayOf(dx: number, dy: number): TidyWay | null {
  if (Math.abs(dx) > Math.abs(dy)) return dx > SWIPE ? "right" : dx < -SWIPE ? "left" : null;
  return dy > SWIPE ? "down" : dy < -SWIPE ? "up" : null;
}

interface TidyUpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: TidySource;
  /** The tasks as they were when the flow opened; they go by in this order. */
  tasks: readonly TidyTask[];
  /** Puts the focus back on the button that opened the flow. */
  returnFocus: () => void;
}

/**
 * "Eingang aufräumen" (B11): one task after the other, large in the middle of the screen.
 * Arrow keys, swipes and four buttons sort it: into the trash, into "Mein Tag", due
 * tomorrow, or priority "Hoch" (the card stays). The space bar skips it, Enter opens it,
 * Ctrl+Z takes the last step back. Each step uses the way of the app and its rights; each
 * offers "Rückgängig". With effects the card flies away in its direction.
 */
export function TidyUp({ open, onOpenChange, source, tasks, returnFocus }: TidyUpProps) {
  const { t } = useTranslation();
  const user = useUser();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const notify = useNotify();
  const play = useSound();
  const { motion } = useEffects();
  const navigate = useNavigate();
  const linkState = useTaskLinkState();
  const hintId = useId();

  // What is still to come, the card in the middle first. A step takes it out at once; a
  // failure or "Rückgängig" puts that one task back in front, and nothing else (B11).
  const [queue, setQueue] = useState<readonly string[]>(() => tasks.map((task) => task.id));
  const [sorted, setSorted] = useState<ReadonlySet<string>>(() => new Set());
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  // What changed at a task that stays on screen: its priority after "↑".
  const [changed, setChanged] = useState<Record<string, Partial<TaskSummary>>>({});
  // The way a finger is pulling the card, shown above it.
  const [pulling, setPulling] = useState<TidyWay | null>(null);
  // How the card in the middle came: after a step forward, or back with "Rückgängig".
  const [arrival, setArrival] = useState<"next" | "back" | "stay">("stay");
  // The card that just left: with effects a copy of it flies away over the next one.
  const [leaving, setLeaving] = useState<{
    title: string;
    way: TidyWay | "skip";
    from: string;
    time: number;
  } | null>(null);
  const card = useRef<HTMLElement>(null);
  const finish = useRef<HTMLButtonElement>(null);
  // Counts the flights, so that each copy is a new one.
  const flights = useRef(0);
  // The flow handed over to the task: its panel takes the focus.
  const away = useRef(false);
  const swipe = useRef<{ x: number; y: number; moved: boolean; transform: string } | null>(null);
  // Read in effects without making them run again: the window going to the background
  // switches effects off for a moment, and that must not move the focus.
  const motionNow = useRef(motion);
  useEffect(() => {
    motionNow.current = motion;
  });

  const byId = new Map(tasks.map((task) => [task.id, task]));
  const base = queue[0] === undefined ? undefined : byId.get(queue[0]);
  const task = base ? { ...base, ...changed[base.id] } : null;
  const editable = task ? hasProjectRole(task.role, "EDIT") : false;
  const ways = WAYS.filter(({ way }) => editable || way === "right");
  const left = queue.length;

  // The new card comes in from below, or from above after "Rückgängig"; it takes the focus.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) {
      finish.current?.focus();
      return;
    }
    element.focus();
    if (!motionNow.current || arrival === "stay" || typeof element.animate !== "function") {
      return;
    }
    element.animate(
      [
        {
          opacity: 0,
          transform: `translate(0, ${arrival === "back" ? "-28px" : "28px"}) scale(0.96)`,
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: duration("--dur-move"), easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [task?.id, arrival]);

  /** The card in the middle goes, and the next one comes at once. */
  const next = (current: TidyTask, way: TidyWay | "skip", from = "none") => {
    flights.current += 1;
    if (motion) setLeaving({ title: current.title, way, from, time: flights.current });
    setArrival("next");
    setQueue((ids) => ids.filter((id) => id !== current.id));
  };
  /** One task comes back in front: after a failure, or with "Rückgängig". */
  const back = (id: string) => {
    setSorted((ids) => without(ids, id));
    setArrival("back");
    setQueue((ids) => (ids.includes(id) ? ids : [id, ...ids]));
  };

  const sentence = (way: TidyWay, title: string) =>
    way === "left" ? t("tasks.trashed", { title }) : t(`tidy.said.${way}`, { title });

  const step = (way: TidyWay, from?: string) => {
    if (!task) return;
    if (!ways.some((entry) => entry.way === way)) return;
    if (way === "up" && task.priority === "HIGH") return;
    const current = task;
    const before = base?.priority ?? current.priority;
    const timeOfDue = current.dueAt ? timeInZone(new Date(current.dueAt), user.timezone) : null;
    const tomorrow = addDays(dateInZone(new Date(), user.timezone), 1);
    play(`sort-${way}`);
    const restore = () => {
      if (way === "up") {
        setChanged((all) => ({ ...all, [current.id]: { priority: before } }));
      } else {
        back(current.id);
      }
    };
    // The server is asked at once; the card only shows where it goes.
    tidyStep(queryClient, current, way, tomorrow, timeOfDue).then(
      (undo) => {
        offerUndo({
          text: sentence(way, current.title),
          undo: async () => {
            await undo();
            restore();
          },
        });
      },
      (error: unknown) => {
        notify(t("tidy.failed", { title: current.title, reason: errorMessage(t, error) }));
        restore();
      },
    );
    if (way === "up") {
      // The card stays, now with priority "Hoch"; it moves up a little and back.
      setChanged((all) => ({ ...all, [current.id]: { priority: "HIGH" } }));
      // Its button is off now: the focus goes back to the card.
      card.current?.focus();
      if (motion && card.current && typeof card.current.animate === "function") {
        card.current.animate(
          [
            { transform: from ?? "none" },
            { transform: "translate(0, -10px)" },
            { transform: "none" },
          ],
          { duration: duration("--dur-move"), easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
        );
      }
      return;
    }
    setSorted((ids) => new Set(ids).add(current.id));
    next(current, way, from);
  };

  const skip = () => {
    if (!task) return;
    setSkipped((ids) => new Set(ids).add(task.id));
    next(task, "skip");
  };

  const openTask = () => {
    if (!task) return;
    away.current = true;
    onOpenChange(false);
    void navigate(`/tasks/${task.id}`, { state: linkState });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !task) return;
    // A key held down does not sort card after card.
    if (event.repeat) {
      if (WAYS.some((entry) => entry.key === event.key) || event.key === " ") {
        event.preventDefault();
      }
      return;
    }
    const onButton = event.target instanceof Element && event.target.closest("button") !== null;
    const arrow = WAYS.find((entry) => entry.key === event.key);
    if (arrow) {
      event.preventDefault();
      step(arrow.way);
      return;
    }
    if (event.key === " " && !onButton) {
      event.preventDefault();
      skip();
      return;
    }
    if (event.key === "Enter" && !onButton) {
      event.preventDefault();
      openTask();
    }
  };

  /** The way a pull goes, if the task may go there. */
  const allowedWay = (dx: number, dy: number) => {
    const way = wayOf(dx, dy);
    if (!way || !ways.some((entry) => entry.way === way)) return null;
    return way === "up" && task?.priority === "HIGH" ? null : way;
  };
  // A finger or the mouse pulls the card; let go far enough, it is sorted that way. A tap
  // opens the task.
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    swipe.current = { x: event.clientX, y: event.clientY, moved: false, transform: "" };
    // The card keeps the pointer while it is pulled, also beyond its edge.
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const start = swipe.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 8) return;
    start.moved = true;
    const turn = motion ? ` rotate(${(dx / 18).toFixed(1)}deg)` : "";
    start.transform = `translate(${String(dx)}px, ${String(dy)}px)${turn}`;
    event.currentTarget.style.transform = start.transform;
    setPulling(allowedWay(dx, dy));
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const start = swipe.current;
    swipe.current = null;
    setPulling(null);
    if (!start) return;
    const element = event.currentTarget;
    if (!start.moved) {
      openTask();
      return;
    }
    // Where it was let go counts, not what the last movement showed.
    const way = allowedWay(event.clientX - start.x, event.clientY - start.y);
    if (way && way !== "up") {
      step(way, start.transform);
      return;
    }
    // Not far enough, or "↑" that keeps the card: it goes back to its place.
    element.style.transform = "";
    if (way === "up") step("up", start.transform);
  };
  /** The browser took the pointer away: the card goes back, and nothing happens. */
  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    swipe.current = null;
    setPulling(null);
    event.currentTarget.style.transform = "";
  };

  const title = t(source === "inbox" ? "tidy.titleInbox" : "tidy.titleOverdue");
  const sub = task ? t("tidy.left", { count: left }) : t("tidy.finished");

  return (
    <FullScreen
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      sub={sub}
      onKeyDown={onKeyDown}
      initialFocus={task ? card : finish}
      returnFocus={() => {
        if (!away.current) returnFocus();
      }}
    >
      {task ? (
        <>
          <div className="relative w-[min(520px,100%)]">
            <article
              key={task.id}
              ref={card}
              // The card takes the focus, so that a screen reader names the task; its keys are
              // those of the flow (arrows, space, Enter).
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              data-tidy-card
              aria-label={t("tidy.card", { title: task.title })}
              aria-describedby={hintId}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              className="relative w-full cursor-grab touch-none rounded-xl bg-card p-7 shadow-float inset-ring inset-ring-border select-none active:cursor-grabbing"
            >
              {pulling ? (
                <span className="absolute -top-3.5 left-1/2 h-7 -translate-x-1/2 rounded-full bg-foreground px-3 text-sm leading-7 font-semibold whitespace-nowrap text-background">
                  {t(`tidy.way.${pulling}`)}
                </span>
              ) : null}
              <h2 className="font-heading text-2xl font-semibold break-words">{task.title}</h2>
              <TidyDescription taskId={task.id} />
              <TidyFacts task={task} />
            </article>
            {leaving ? (
              <FlyingCard
                key={leaving.time}
                {...leaving}
                onDone={() => {
                  setLeaving((current) => (current?.time === leaving.time ? null : current));
                }}
              />
            ) : null}
          </div>
          <div className="grid w-[min(520px,100%)] grid-cols-2 gap-2 md:grid-cols-4">
            {ways.map(({ way, icon: Icon }) => (
              <Button
                key={way}
                type="button"
                variant="secondary"
                disabled={way === "up" && task.priority === "HIGH"}
                onClick={() => {
                  step(way);
                }}
              >
                <Icon aria-hidden="true" />
                {t(`tidy.way.${way}`)}
              </Button>
            ))}
          </div>
          <p
            id={hintId}
            className="flex flex-wrap items-center justify-center gap-x-4.5 gap-y-1.5 text-sm text-muted-foreground"
          >
            <span>{t("tidy.keys.skip")}</span>
            <span>{t("tidy.keys.open")}</span>
            <span>{t("tidy.keys.undo")}</span>
          </p>
        </>
      ) : (
        <EmptyState
          icon={CheckIcon}
          title={
            sorted.size > 0
              ? t("tidy.sorted", { count: sorted.size })
              : skipped.size > 0
                ? t("tidy.nothingSorted")
                : t(source === "inbox" ? "tidy.emptyInbox" : "tidy.emptyOverdue")
          }
          text={
            skipped.size > 0
              ? t("tidy.skipped", { count: skipped.size })
              : sorted.size > 0
                ? t("tidy.allSorted")
                : t("tidy.nothingHere")
          }
          action={
            <Button
              ref={finish}
              type="button"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t("common.close")}
            </Button>
          }
        />
      )}
    </FullScreen>
  );
}

/** A set without one of its entries. */
function without(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!ids.has(id)) return ids;
  const rest = new Set(ids);
  rest.delete(id);
  return rest;
}

/**
 * The card that was just sorted, flying away in its direction over the next one (J6). It is
 * only a picture: no screen reader hears it and it takes no click. The next card is there
 * already: nothing waits for the flight.
 */
function FlyingCard({
  title,
  way,
  from,
  onDone,
}: {
  title: string;
  way: TidyWay | "skip";
  from: string;
  onDone: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const ended = useRef(onDone);
  useEffect(() => {
    ended.current = onDone;
  });
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || typeof node.animate !== "function") {
      ended.current();
      return;
    }
    const animation = node.animate(
      [
        { transform: from, opacity: 1 },
        { transform: FLY[way], opacity: 0 },
      ],
      { duration: duration("--dur-open"), easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
    );
    animation.onfinish = () => {
      ended.current();
    };
    return () => {
      animation.cancel();
    };
  }, [from, way]);
  return (
    <div
      ref={element}
      aria-hidden="true"
      data-flying-card
      className="pointer-events-none absolute inset-x-0 top-0 rounded-xl bg-card p-7 shadow-float inset-ring inset-ring-border"
    >
      <p className="font-heading text-2xl font-semibold break-words">{title}</p>
    </div>
  );
}

/** The start of the description, in at most three lines; it comes with the task itself. */
function TidyDescription({ taskId }: { taskId: string }) {
  const details = useTask(taskId);
  const text = details.data?.description.trim() ?? "";
  if (!text) return null;
  return <p className="mt-2.5 line-clamp-3 break-words text-muted-foreground">{text}</p>;
}

/** Due date, priority and customer of the task in the middle, or that it is not planned. */
function TidyFacts({ task }: { task: TidyTask }) {
  const { t } = useTranslation();
  const facts =
    task.dueDate !== null ||
    Boolean(task.deadline) ||
    task.priority !== "NONE" ||
    task.customer !== null;
  return (
    <p className="mt-4.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
      {facts ? null : <span>{t("tidy.notPlanned")}</span>}
      {task.dueDate !== null ? <DueLabel task={task} /> : null}
      <DeadlineLabel task={task} />
      {task.priority === "NONE" ? null : (
        <span className="inline-flex items-center gap-1.5">
          <FlagIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">{t("tasks.priority.label")}: </span>
          {t(`tasks.priority.${task.priority}`)}
        </span>
      )}
      {task.customer ? (
        <span className="inline-flex items-center gap-1.5">
          <BuildingIcon aria-hidden="true" className="size-3.5" />
          {task.customer.name}
        </span>
      ) : null}
    </p>
  );
}
