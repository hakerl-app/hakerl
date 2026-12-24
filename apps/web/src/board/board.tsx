import { DndContext, useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { type BoardInfo, type ColumnInfo, columnLoad, type TaskSummary } from "@hakerl/shared";
import { CircleCheckIcon, PlusIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { mergeable } from "@/ai/mergeable";
import { useMergeFlow } from "@/ai/use-merge-flow";
import { useAiStatus } from "@/ai/queries";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { QuickField } from "@/components/quick-field";
import { entryBody, useParsedEntry } from "@/tasks/quick-parse";
import { QuickParts } from "@/tasks/quick-parts";
import { PasteLinesDialog } from "@/tasks/paste-lines";
import { insertAsLine, pastedBody } from "@/tasks/paste-state";
import { type PasteAt, pasteLinesHandler } from "@/tasks/pasted-lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spotlight } from "@/effects/spotlight";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { useIsPhone } from "@/lib/use-is-phone";
import { Dock } from "@/layout/dock";
import { cn } from "@/lib/utils";
import { useProject } from "@/projects/queries";
import { useBoard, useUpdateTask } from "@/tasks/queries";

import type { ColumnDropData } from "./board-dnd";
import { Card } from "./card";
import { ColumnCount, type ColumnLoad, LimitField } from "./column-limit";
import { ColumnMenu } from "./column-menu";
import { MergeGlowContext } from "./merge-glow";
import { useAddCard, useColumnMutations } from "./queries";
import { useLaneDrag } from "./use-lane-drag";

interface ColumnProps {
  column: ColumnInfo;
  columns: readonly ColumnInfo[];
  cards: readonly TaskSummary[];
  canEdit: boolean;
  /** Cards stay where they are and none is added (a filter is on). */
  locked: boolean;
  projectId: string;
  mutations: ReturnType<typeof useColumnMutations>;
  /** Checks cards off; shared by all cards of the board. */
  update: ReturnType<typeof useUpdateTask>;
  /** The colour of the project (C15), for the stripe of each card. */
  color: string | null | undefined;
  /** Tells the board that the menu of this column is moving it. */
  onMove: () => void;
  /** Tells the board that this column was deleted. */
  onDeleted: () => void;
  /** Whether the name is a field right now. The board knows: on a phone its tabs ask for it. */
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  /** Whether the limit is a field right now (C13); as with the name, the board knows. */
  limiting: boolean;
  onLimiting: (limiting: boolean) => void;
  /** The open cards against the limit (C13), or null where none is shown: a filter, a lane. */
  load: ColumnLoad | null;
  /**
   * On a phone the columns stand as tabs above the board (V35): the column has no head of
   * its own there, and new cards are typed into the line at the bottom of the screen (V37).
   */
  phone: boolean;
  /**
   * The name of the lane this column belongs to (C8). In a lane the cards move, but the
   * columns are not changed and no card is added: that is the work of the board itself.
   */
  lane?: string | undefined;
}

/**
 * The name of a column as a field (V30): the whole name is marked, typing replaces it. Enter
 * and leaving the field save, Escape gives up; an empty or unchanged name saves nothing.
 */
function RenameField({
  column,
  onSave,
  onEnd,
}: {
  column: ColumnInfo;
  onSave: (name: string) => void;
  /** How it ended: with a key, or because the field was left. */
  onEnd: (how: "key" | "left") => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(column.name);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const end = (how: "key" | "left", save: boolean) => {
    // Once only: the field loses the focus when it goes away, and must not save again.
    if (done.current) return;
    done.current = true;
    const wanted = name.trim();
    if (save && wanted && wanted !== column.name) onSave(wanted);
    onEnd(how);
  };
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        end("key", true);
      }}
    >
      <Input
        ref={field}
        aria-label={t("board.columnName", { name: column.name })}
        maxLength={60}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        onBlur={() => {
          end("left", true);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // Escape gives the change up; the name is the stored one again.
          event.preventDefault();
          end("key", false);
        }}
      />
    </form>
  );
}

/**
 * One column of the board: its name, its number of cards and its menu, then the cards and a
 * field for a new card. A column has no box (V27): the page is white, the cards carry the
 * weight. The name is changed right in the title (V30).
 */
function Column({
  column,
  columns,
  cards,
  canEdit,
  locked,
  projectId,
  mutations,
  update,
  color,
  onMove,
  onDeleted,
  renaming,
  onRenaming,
  limiting,
  onLimiting,
  load,
  phone,
  lane,
}: ColumnProps) {
  const { t } = useTranslation();
  /** Whether this column can be renamed, moved, deleted and get new cards here. */
  const managing = canEdit && lane === undefined;
  const add = useAddCard(projectId);
  // Several lines pasted at once (B8): the question before they become cards here.
  const [pasted, setPasted] = useState<{ lines: string[]; at: PasteAt } | null>(null);
  // Cards are typed one after the other: the field is free again the moment one is sent.
  // Quick entry (B4): day, time, "@Person" and "!Priorität"; the place is this column.
  const entry = useParsedEntry(
    (read) => add.mutateAsync({ ...entryBody(read), columnId: column.id }),
    { target: projectId, withProjects: false },
  );
  const headingId = useId();
  // How the field for the name or the limit ended: with a key, the focus goes back to the
  // menu it was asked from. After a click elsewhere it stays where the click put it.
  const ended = useRef<"key" | "left" | null>(null);
  const editing = renaming || limiting;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current === editing) return;
    wasEditing.current = editing;
    if (!editing && ended.current === "key") {
      document.querySelector<HTMLElement>(`[data-column-menu="${column.id}"]`)?.focus();
    }
    ended.current = null;
  }, [editing, column.id]);
  // The column itself takes a card too: that is how a card gets into an empty column.
  const data: ColumnDropData = { type: "column", count: cards.length };
  const { setNodeRef } = useDroppable({ id: column.id, data });

  // A new card (V28): a quiet button at the end of the column turns into a field. Enter adds
  // the card and the field stays for the next one; Escape closes it.
  const [entering, setEntering] = useState(false);
  const entryField = useRef<HTMLInputElement>(null);
  const entryButton = useRef<HTMLButtonElement>(null);
  const wasEntering = useRef(false);
  // Escape gives the focus back to the button; a click elsewhere keeps it where it went.
  const backToButton = useRef(false);
  useEffect(() => {
    if (wasEntering.current === entering) return;
    wasEntering.current = entering;
    if (entering) entryField.current?.focus();
    else if (backToButton.current) entryButton.current?.focus();
  }, [entering]);
  const onAdd = (event: SyntheticEvent) => {
    event.preventDefault();
    entry.submit();
  };

  return (
    <section
      // In a lane the column says which lane it belongs to: the same column stands in each.
      {...(lane === undefined
        ? { "aria-labelledby": headingId }
        : { "aria-label": `${column.name}${t("board.laneSuffix", { name: lane })}` })}
      // On a phone one column fills most of the screen and the board is swiped sideways. From
      // 768 px the columns share the width: at least 248 px each, growing evenly up to
      // 360 px; only when the least width does not fit, the board scrolls sideways (U5).
      data-column={column.id}
      className="flex w-full shrink-0 snap-start flex-col gap-2 md:w-auto md:max-w-90 md:flex-[1_0_15.5rem]"
    >
      {/*
        4 px at both ends: the area to hit of the menu (44 px) stays inside the column. On a
        phone the row above the board names the column; its head only shows while the name
        is a field.
      */}
      <div
        className={cn(
          "flex min-h-control items-center gap-2 px-1",
          // The help below the field for the limit takes a line of its own.
          limiting && "flex-wrap gap-y-1.5",
          // Out of sight, but still the heading of the column for screen readers.
          phone && !editing && "sr-only",
        )}
      >
        {/*
          The look of every group heading (V42): the size of the text, semibold. While the
          name is a field, the heading stays for screen readers: it names the column.
        */}
        <h2
          id={headingId}
          data-group-heading
          className={cn(
            "min-w-0 font-sans font-semibold break-words text-foreground",
            renaming && "sr-only",
          )}
        >
          {managing && !phone && !renaming ? (
            // One click on the name makes it a field (V68); the menu has the way too.
            <button
              type="button"
              title={t("board.renameColumn")}
              className="relative -mx-1 cursor-text rounded-md px-1 text-left break-words before:absolute before:inset-x-0 before:-inset-y-3 hover:bg-well"
              onClick={() => {
                onRenaming(true);
              }}
            >
              {column.name}
            </button>
          ) : (
            column.name
          )}
        </h2>
        {renaming ? (
          <RenameField
            column={column}
            onSave={(name) => {
              mutations.update.mutate({ id: column.id, changes: { name } });
            }}
            onEnd={(how) => {
              ended.current = how;
              onRenaming(false);
            }}
          />
        ) : null}
        {column.done ? (
          // The done column says so with a sign that has a name, not by a colour (C11, V27).
          <span
            role="img"
            aria-label={t("board.doneColumn")}
            title={t("board.doneColumn")}
            className="inline-flex shrink-0 text-muted-foreground"
          >
            <CircleCheckIcon aria-hidden="true" className="size-4" />
          </span>
        ) : null}
        {renaming ? null : <ColumnCount count={cards.length} load={load} />}
        {limiting ? (
          <LimitField
            column={column}
            onSave={(limit) => {
              mutations.update.mutate({ id: column.id, changes: { limit } });
            }}
            onEnd={(how) => {
              ended.current = how;
              onLimiting(false);
            }}
          />
        ) : null}
        {managing && !phone ? (
          <span className="ml-auto flex shrink-0">
            <ColumnMenu
              column={column}
              columns={columns}
              mutations={mutations}
              onRename={() => {
                onRenaming(true);
              }}
              onLimit={() => {
                onLimiting(true);
              }}
              onMove={onMove}
              onDeleted={onDeleted}
            />
          </span>
        ) : null}
      </div>
      <FormError
        message={
          entry.failed
            ? t("errors.entryNotSaved", {
                text: entry.failed.text,
                reason: errorMessage(t, entry.failed.error),
              })
            : null
        }
      />
      {/*
        Where a card can be dropped: the cards and the button below them. An empty column has
        no box of its own (V27): there the place of the button takes the card. The area stays
        about as high as a card on purpose: the keyboard finds its target by how much of the
        card overlaps it, and against a tall area a card next door would win.
      */}
      <div ref={setNodeRef} className="flex min-h-11 flex-col gap-2">
        <SortableContext
          // Named after the column: the keyboard asks a card which column it lies in.
          id={column.id}
          items={cards.map((card) => card.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul aria-labelledby={headingId} className="flex flex-col gap-2 empty:hidden">
            {cards.map((card) => (
              <Card
                key={card.id}
                task={card}
                movable={canEdit && !locked}
                canCheck={canEdit}
                update={update}
                color={color}
              />
            ))}
          </ul>
        </SortableContext>
        {managing && !locked && !phone ? (
          entering ? (
            <form onSubmit={onAdd}>
              {pasted ? (
                <PasteLinesDialog
                  lines={pasted.lines}
                  options={{ target: projectId, withProjects: false }}
                  place={{ kind: "column", column: column.name }}
                  create={(task) => add.mutateAsync({ ...pastedBody(task), columnId: column.id })}
                  onCancel={() => {
                    setPasted(null);
                  }}
                  onDone={() => {
                    setPasted(null);
                  }}
                  onInsertAsLine={(text) => {
                    entry.setText(insertAsLine(pasted.at, text));
                    setPasted(null);
                  }}
                  returnFocus={() => entryField.current ?? entryButton.current}
                />
              ) : null}
              <Input
                ref={entryField}
                aria-label={t("board.addCard", { name: column.name })}
                placeholder={t("board.addCardPlaceholder")}
                maxLength={300}
                value={entry.text}
                onChange={(event) => {
                  entry.setText(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  backToButton.current = true;
                  entry.setText("");
                  setEntering(false);
                }}
                onPaste={pasteLinesHandler((lines, at) => {
                  setPasted({ lines, at });
                })}
                onBlur={() => {
                  // Left empty, the field is the button again. With text in it, it stays:
                  // nothing typed is lost by a click elsewhere; nor while pasted lines wait.
                  if (entry.text.trim() || pasted) return;
                  backToButton.current = false;
                  setEntering(false);
                }}
              />
              <div className="mt-2 empty:hidden">
                <QuickParts
                  entry={entry.parsed}
                  onDismiss={(part) => {
                    entry.dismiss(part);
                    entryField.current?.focus();
                  }}
                />
              </div>
            </form>
          ) : (
            <Button
              ref={entryButton}
              type="button"
              variant="plain"
              tone="quiet"
              className="self-start"
              // The name holds the word on the button and says which column.
              aria-label={t("board.addCardIn", { name: column.name })}
              onClick={() => {
                setEntering(true);
              }}
            >
              <PlusIcon aria-hidden="true" />
              {t("board.addCardButton")}
            </Button>
          )
        ) : null}
      </div>
    </section>
  );
}

/**
 * The board of a project (C1, G2): columns side by side, cards to drag between and within
 * them. The order is stored on the server and is the same for everybody (spec 4.4).
 */
interface BoardProps {
  projectId: string;
  canEdit: boolean;
  /** Which cards to show (C3); without it, all. */
  visible?: (task: TaskSummary) => boolean;
  /** No dragging and no new cards: while a filter hides cards, places could not be told apart. */
  locked?: boolean;
  /**
   * Opens the form for a new column (C1). On a phone the board offers it with a "+" at the
   * end of the row of tabs; in a wide window the button stands in the header.
   * @param opener the button that asked; the focus goes back to it when the form closes
   */
  onAddColumn?: (opener: HTMLElement) => void;
  /**
   * The name of the lane this board shows (C8): only the cards of the lane, moved between
   * columns and within the lane. Columns are not changed and no card is added in a lane.
   */
  lane?: string;
}

export function Board({
  projectId,
  canEdit,
  visible,
  locked = false,
  onAddColumn,
  lane,
}: BoardProps) {
  const { t } = useTranslation();
  const phone = useIsPhone();
  const board = useBoard(projectId);
  // The colour of the project (C15) for the stripe of the cards; the page asked for it already.
  const project = useProject(projectId);
  // "Zusammenführen" (K14): a card that rests a second on the middle of another and is let go
  // there opens the preview. The card below is the target and stays.
  const ai = useAiStatus(projectId, canEdit).data;
  const mergeFlow = useMergeFlow();
  const taskOf = (id: string) => board.data?.tasks.find((task) => task.id === id);
  const drag = useLaneDrag(
    projectId,
    board.data,
    "board",
    canEdit && !locked && lane === undefined && ai?.available === true
      ? {
          canMerge: (sourceId, targetId) => {
            const source = taskOf(sourceId);
            const target = taskOf(targetId);
            return !!source && !!target && mergeable(source) && mergeable(target);
          },
          onMerge: (sourceId, targetId) => {
            mergeFlow.start(targetId, sourceId);
          },
        }
      : undefined,
    lane === undefined ? undefined : visible,
  );
  const mutations = useColumnMutations(projectId);
  const { update: updateColumn, remove: removeColumn } = mutations;
  const update = useUpdateTask();
  // A card that is checked off moves to the done column and is built anew there: the focus
  // goes with it (same rule as in the lists).
  const cards = useKeepRowFocus(board.dataUpdatedAt, () => null);
  const scroller = useRef<HTMLDivElement>(null);
  // The column whose name or limit is a field right now; one at a time.
  const [editing, setEditing] = useState<{ id: string; what: "name" | "limit" } | null>(null);
  const setRenamingId = (id: string | null) => {
    setEditing(id === null ? null : { id, what: "name" });
  };
  // On a phone one column is in sight (V35): the one its tab names. Swiping changes it too.
  const [shownId, setShownId] = useState<string | null>(null);
  const boardColumns = board.data?.columns ?? [];
  const found = boardColumns.find((column) => column.id === shownId);
  // The place of the column in sight. When that column goes (deleted here or by somebody
  // else), the board does not move: the column that takes its place is in sight then, and
  // tab, menu and the line for a new card belong to it.
  const [shownPlace, setShownPlace] = useState(0);
  const foundPlace = found ? boardColumns.indexOf(found) : -1;
  if (foundPlace >= 0 && foundPlace !== shownPlace) setShownPlace(foundPlace);
  const shown = found ?? boardColumns[Math.min(shownPlace, boardColumns.length - 1)];
  // The column the board has to settle on after the one in sight went.
  const [settleOn, setSettleOn] = useState<string | null>(null);
  if (!found && shown && shownId !== null) {
    setShownId(shown.id);
    setSettleOn(shown.id);
  }
  useEffect(() => {
    if (settleOn === null) return;
    const within = scroller.current;
    const column = within?.querySelector<HTMLElement>(`[data-column="${settleOn}"]`);
    if (within && column) within.scrollTo({ left: column.offsetLeft, behavior: "auto" });
  }, [settleOn]);
  // The column a tab asked for, while the board is still on its way there: the columns it
  // passes do not count.
  const headingFor = useRef<string | null>(null);
  const showColumn = (id: string, focusTab = false) => {
    headingFor.current = id;
    setShownId(id);
    const within = scroller.current;
    const column = within?.querySelector<HTMLElement>(`[data-column="${id}"]`);
    if (within && column) {
      within.scrollTo({
        left: column.offsetLeft,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    }
    if (focusTab) document.querySelector<HTMLElement>(`[data-column-tab="${id}"]`)?.focus();
  };
  // A new card on a phone: typed into the line at the bottom, for the column in sight (V37).
  const addCard = useAddCard(projectId);
  const [dockPasted, setDockPasted] = useState<{ lines: string[]; at: PasteAt } | null>(null);
  const dockField = useRef<HTMLInputElement>(null);
  const dockEntry = useParsedEntry(
    (read) => addCard.mutateAsync({ ...entryBody(read), columnId: shown?.id ?? "" }),
    { target: projectId, withProjects: false },
  );
  /**
   * The keyboard focus at the menus of the columns. A column that was moved keeps the focus
   * on its menu, also though it changed places on the page. After a column was deleted the
   * focus goes to the menu of the column that stands at its place.
   */
  const refocus = useRef<{ columnId: string } | { place: number } | null>(null);
  const changing = updateColumn.isPending || removeColumn.isPending;
  const columnOrder = board.data?.columns.map((column) => column.id).join(" ");
  useEffect(() => {
    const wanted = refocus.current;
    if (!wanted || changing) return;
    refocus.current = null;
    // The menus of the columns stand in the board; on a phone the one menu stands above it,
    // at the tabs. Both are inside the element around the board.
    const within = scroller.current?.parentElement;
    if (!within) return;
    if ("columnId" in wanted) {
      within.querySelector<HTMLElement>(`[data-column-menu="${wanted.columnId}"]`)?.focus();
    } else {
      const menus = [...within.querySelectorAll<HTMLElement>("[data-column-menu]")];
      menus[Math.min(wanted.place, menus.length - 1)]?.focus();
    }
  }, [changing, columnOrder]);

  if (board.isPending) return <p role="status">{t("common.loading")}</p>;
  if (board.isError) return <FormError message={errorMessage(t, board.error)} />;
  const data: BoardInfo = board.data;
  const byId = new Map(data.tasks.map((task) => [task.id, task]));
  /** The cards of a column as they stand now, also while a card is dragged. */
  const cardsOf = (column: ColumnInfo) =>
    (drag.lanes[column.id] ?? []).flatMap((id) => byId.get(id) ?? []);
  /**
   * The open cards of the whole column against its limit (C13). Not with a filter and not in
   * a lane: there the number counts the cards in sight, and a limit would not fit to it.
   */
  const loadOf = (column: ColumnInfo): ColumnLoad | null =>
    visible === undefined && lane === undefined
      ? columnLoad(
          column,
          cardsOf(column).map((card) => ({ columnId: column.id, done: card.done })),
        )
      : null;
  const failure = drag.error ?? updateColumn.error ?? removeColumn.error ?? update.error;

  return (
    <div ref={cards} className="flex flex-col gap-3">
      <FormError
        message={
          dockEntry.failed
            ? t("errors.entryNotSaved", {
                text: dockEntry.failed.text,
                reason: errorMessage(t, dockEntry.failed.error),
              })
            : failure
              ? errorMessage(t, failure)
              : null
        }
      />
      {data.tasks.length === 0 && lane === undefined ? (
        <p className="text-muted-foreground">
          {t(canEdit ? "tasks.empty" : "tasks.emptyReadOnly")}
        </p>
      ) : null}
      {phone && shown ? (
        // The columns as tabs with their number of cards (V35). At the end of the line stand
        // "+" for a new column and the menu of the column in sight.
        <div className="-mt-2 flex items-center gap-1">
          {/*
            Buttons in a toolbar, not tabs: every column stays in the page, and the row only
            says which one is in sight and scrolls to another. The arrow keys walk the row.
          */}
          <div
            role="toolbar"
            aria-label={
              lane === undefined ? t("board.columns") : t("board.laneColumns", { name: lane })
            }
            className="-mx-1 flex min-w-0 flex-1 gap-0.5 overflow-x-auto px-1 [scrollbar-width:none]"
          >
            {data.columns.map((column, place) => {
              const selected = column.id === shown.id;
              const count = cardsOf(column).filter((card) => !visible || visible(card)).length;
              return (
                <button
                  key={column.id}
                  type="button"
                  data-column-tab={column.id}
                  aria-current={selected ? "true" : undefined}
                  tabIndex={selected ? 0 : -1}
                  className="relative my-1.5 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-muted-foreground before:absolute before:inset-x-0 before:-inset-y-1.5 aria-[current]:bg-secondary aria-[current]:font-semibold aria-[current]:text-secondary-foreground"
                  onClick={() => {
                    showColumn(column.id);
                  }}
                  onKeyDown={(event) => {
                    // The arrow keys walk the row, as in every toolbar.
                    const step =
                      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                    const next = data.columns[place + step];
                    if (step === 0 || !next) return;
                    event.preventDefault();
                    showColumn(next.id, true);
                  }}
                >
                  {/*
                    Spaces between the parts, so that the name of the button reads as words
                    (C13). In the flex row they take no room.
                  */}
                  {column.name}{" "}
                  {column.done ? (
                    <>
                      <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="sr-only">{t("board.doneColumn")}</span>{" "}
                    </>
                  ) : null}
                  <ColumnCount count={count} load={loadOf(column)} onButton />
                </button>
              );
            })}
          </div>
          {canEdit && onAddColumn && lane === undefined ? (
            <Button
              type="button"
              variant="icon"
              data-add-column
              aria-label={t("board.addColumn")}
              onClick={(event) => {
                onAddColumn(event.currentTarget);
              }}
            >
              <PlusIcon aria-hidden="true" />
            </Button>
          ) : null}
          {canEdit && lane === undefined ? (
            <ColumnMenu
              // Built anew for another column, so that its menu starts closed.
              key={shown.id}
              column={shown}
              columns={data.columns}
              mutations={mutations}
              onRename={() => {
                setRenamingId(shown.id);
              }}
              onLimit={() => {
                setEditing({ id: shown.id, what: "limit" });
              }}
              onMove={() => {
                refocus.current = { columnId: shown.id };
              }}
              onDeleted={() => {
                refocus.current = {
                  place: data.columns.findIndex((column) => column.id === shown.id),
                };
              }}
            />
          ) : null}
        </div>
      ) : null}
      {phone && canEdit && !locked && shown && lane === undefined ? (
        <Dock>
          <QuickField
            ref={dockField}
            label={t("board.addCard", { name: shown.name })}
            placeholder={t("board.addCardDock", { name: shown.name })}
            value={dockEntry.text}
            onChange={dockEntry.setText}
            onSubmit={dockEntry.submit}
            onPasteLines={(lines, at) => {
              setDockPasted({ lines, at });
            }}
          />
          {dockPasted ? (
            <PasteLinesDialog
              lines={dockPasted.lines}
              options={{ target: projectId, withProjects: false }}
              place={{ kind: "column", column: shown.name }}
              create={(task) => addCard.mutateAsync({ ...pastedBody(task), columnId: shown.id })}
              onCancel={() => {
                setDockPasted(null);
              }}
              onDone={() => {
                setDockPasted(null);
              }}
              onInsertAsLine={(text) => {
                dockEntry.setText(insertAsLine(dockPasted.at, text));
                setDockPasted(null);
              }}
              returnFocus={() => dockField.current}
            />
          ) : null}
          <div className="mt-2 empty:hidden">
            <QuickParts entry={dockEntry.parsed} onDismiss={dockEntry.dismiss} />
          </div>
        </Dock>
      ) : null}
      {mergeFlow.dialog}
      <DndContext {...drag.context}>
        <MergeGlowContext value={drag.merging}>
          <Spotlight>
            {/*
          The board scrolls sideways on its own; the page never does. "relative" keeps the
          texts for screen readers (positioned absolutely) inside the scrolling area. On a
          phone one column fills the width: swiping stops at a column, and its tab follows.
        */}
            <div
              ref={scroller}
              role="group"
              aria-label={
                lane === undefined ? t("board.label") : t("board.laneLabel", { name: lane })
              }
              // On a phone the board always scrolls sideways, also while it holds nothing to
              // focus: it takes the focus itself then, so that the arrow keys can scroll it.
              {...(phone ? { tabIndex: 0 } : {})}
              className="relative flex snap-x items-start gap-4 overflow-x-auto pb-2 max-md:snap-mandatory"
              onScroll={(event) => {
                if (!phone) return;
                const within = event.currentTarget;
                const nearest = [
                  ...within.querySelectorAll<HTMLElement>("[data-column]"),
                ].reduce<HTMLElement | null>(
                  (best, column) =>
                    !best ||
                    Math.abs(column.offsetLeft - within.scrollLeft) <
                      Math.abs(best.offsetLeft - within.scrollLeft)
                      ? column
                      : best,
                  null,
                );
                const id = nearest?.dataset["column"];
                if (headingFor.current !== null) {
                  // Arrived at the column a tab asked for: from here on swiping counts again.
                  if (id === headingFor.current) headingFor.current = null;
                  return;
                }
                if (id && id !== shown?.id) setShownId(id);
              }}
              onScrollEnd={() => {
                headingFor.current = null;
              }}
            >
              {data.columns.map((column, place) => (
                <Column
                  key={column.id}
                  onMove={() => {
                    refocus.current = { columnId: column.id };
                  }}
                  onDeleted={() => {
                    refocus.current = { place };
                  }}
                  column={column}
                  columns={data.columns}
                  cards={cardsOf(column).filter((card) => !visible || visible(card))}
                  load={loadOf(column)}
                  canEdit={canEdit}
                  locked={locked}
                  projectId={projectId}
                  mutations={mutations}
                  update={update}
                  color={project.data?.color}
                  phone={phone}
                  renaming={editing?.id === column.id && editing.what === "name"}
                  limiting={editing?.id === column.id && editing.what === "limit"}
                  lane={lane}
                  onRenaming={(renaming) => {
                    setRenamingId(renaming ? column.id : null);
                  }}
                  onLimiting={(limiting) => {
                    setEditing(limiting ? { id: column.id, what: "limit" } : null);
                  }}
                />
              ))}
            </div>
          </Spotlight>
        </MergeGlowContext>
      </DndContext>
    </div>
  );
}
