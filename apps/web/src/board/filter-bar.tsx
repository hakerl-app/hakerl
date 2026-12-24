import { type ProjectFieldInfo, TASK_PRIORITIES, type TaskSummary } from "@hakerl/shared";
import { ChevronDownIcon, FilterIcon, SaveIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { focusOptionList } from "@/components/ui/option-focus";
import { Popup } from "@/components/ui/popup";
import { OptionList, Select, type SelectOption } from "@/components/ui/select";

import {
  activeFilters,
  choicesOf,
  fieldGrouping,
  FILTER_FEATURE as FEATURE,
  filterValueText as valueText,
  DUE_FILTERS,
  type FieldCondition,
  fieldFilters,
  fieldFilterText,
  filterCount,
  type FilterKey,
  type Grouping,
  GROUPINGS,
  NONE,
  type TaskFilter,
} from "./filters";

function Choice({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <Select id={id} value={value} onValueChange={onChange} options={options} />
    </div>
  );
}

const ANY = "";
const WITH = "set";

/**
 * The condition on one own field (A15). A text, number or day: with a value or without one.
 * A choice: one or more of its values, "Ohne Wert" among them if wanted.
 */
function FieldChoice({
  field,
  condition,
  onChange,
}: {
  field: ProjectFieldInfo;
  condition: FieldCondition | null;
  onChange: (condition: FieldCondition | null) => void;
}) {
  const { t } = useTranslation();
  if (field.kind === "CHOICE") {
    return <ValuesChoice field={field} condition={condition} onChange={onChange} />;
  }
  return (
    <Choice
      label={field.name}
      value={condition === WITH || condition === NONE ? condition : ANY}
      onChange={(value) => {
        onChange(value === WITH ? WITH : value === NONE ? NONE : null);
      }}
      options={[
        { value: ANY, label: t("board.filter.anyValue") },
        { value: WITH, label: t("board.filter.withValueOption") },
        { value: NONE, label: t("board.filter.withoutValueOption") },
      ]}
    />
  );
}

/** "ist einer von": the values of a choice to tick, the list stays open while ticking. */
function ValuesChoice({
  field,
  condition,
  onChange,
}: {
  field: ProjectFieldInfo;
  condition: FieldCondition | null;
  onChange: (condition: FieldCondition | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const chosen: readonly string[] = Array.isArray(condition)
    ? condition
    : condition === NONE
      ? [NONE]
      : [];
  const options: SelectOption[] = [
    ...field.options.map((option) => ({ value: option.id, label: option.name })),
    { value: NONE, label: t("board.filter.withoutValueOption") },
  ];
  const face =
    condition === null
      ? t("board.filter.anyValue")
      : condition === WITH
        ? t("board.filter.withValueOption")
        : new Intl.ListFormat(i18n.language, { type: "disjunction" }).format(
            chosen.map(
              (value) =>
                options.find((option) => option.value === value)?.label ?? t("board.filter.gone"),
            ),
          );
  const toggle = (value: string) => {
    const next = new Set(chosen);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    // In the order of the values; values that are gone drop out.
    const ordered = options.map((option) => option.value).filter((entry) => next.has(entry));
    onChange(ordered.length > 0 ? ordered : null);
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="field-label">
        {field.name}
      </label>
      <Popup
        open={open}
        onOpenChange={setOpen}
        label={field.name}
        list
        onOpenAutoFocus={focusOptionList}
        trigger={
          <button
            id={id}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listId}
            className="field flex w-full items-center justify-between gap-2 text-left"
          >
            <span
              className={
                condition === null
                  ? "min-w-0 flex-1 truncate text-muted-foreground"
                  : "min-w-0 flex-1 truncate"
              }
            >
              {face}
            </span>
            <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        }
      >
        <OptionList
          id={listId}
          multiple
          options={options}
          isSelected={(value) => chosen.includes(value)}
          onSelect={toggle}
          label={field.name}
        />
      </Popup>
    </div>
  );
}

interface FilterWindowProps {
  /** All tasks of the project: what the filters offer comes from them. */
  tasks: readonly TaskSummary[];
  /** The own fields of the project (A15): one condition each. */
  fields: readonly ProjectFieldInfo[];
  filter: TaskFilter;
  grouping: Grouping;
  /** Grouping is offered for the list; the board has its columns. */
  canGroup: boolean;
  /** Whether the project has several columns to group by. */
  hasColumns: boolean;
  onChange: (key: FilterKey | "group", value: string | null) => void;
  /** Sets or takes off the condition on an own field. */
  onFieldChange: (fieldId: string, condition: FieldCondition | null) => void;
  /** Takes every filter off. */
  onReset: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens "Filter speichern" (B7); offered while a filter or a grouping is on. */
  onSave?: (() => void) | undefined;
  /** On a phone the button stands in a row of plain ones, without a frame (V68). */
  phone: boolean;
}

/**
 * The filter of a project (C3, V31): one window with the five features person, label,
 * priority, due date and customer, and for the list the grouping. What they offer comes from
 * the tasks of the project. A choice counts at once; the tasks behind the window follow.
 */
export function FilterWindow({
  tasks,
  fields,
  filter,
  grouping,
  canGroup,
  hasColumns,
  onChange,
  onFieldChange,
  onReset,
  open,
  onOpenChange,
  onSave,
  phone,
}: FilterWindowProps) {
  const { t } = useTranslation();
  const { people, labels, customers } = choicesOf(tasks);
  const count = filterCount(filter);
  /**
   * A choice from the address that no task offers any more (the last task of that person was
   * handed on, say) still stands in the select, so the field never claims "all" while a
   * filter is on.
   */
  const stale = (value: string | null, known: readonly { id: string }[]): SelectOption[] =>
    value !== null && value !== NONE && !known.some((entry) => entry.id === value)
      ? [{ value, label: t("board.filter.gone") }]
      : [];

  return (
    <Popup
      open={open}
      onOpenChange={onOpenChange}
      label={t("board.filter.legend")}
      align="end"
      className="gap-3 [--popup-pad:0.75rem] md:w-80"
      trigger={
        <Button
          type="button"
          variant={phone ? "plain" : "secondary"}
          data-filter-toggle
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <FilterIcon aria-hidden="true" />
          <FilterName count={count} />
        </Button>
      }
    >
      <Choice
        label={t("board.filter.person")}
        value={filter.person ?? ""}
        onChange={(value) => {
          onChange("person", value || null);
        }}
        options={[
          { value: "", label: t("board.filter.anyPerson") },
          ...people.map((person) => ({ value: person.id, label: person.name })),
          { value: NONE, label: t("board.group.nobody") },
          ...stale(filter.person, people),
        ]}
      />
      <Choice
        label={t("board.filter.label")}
        value={filter.label ?? ""}
        onChange={(value) => {
          onChange("label", value || null);
        }}
        options={[
          { value: "", label: t("board.filter.anyLabel") },
          ...labels.map((label) => ({ value: label.id, label: label.name })),
          { value: NONE, label: t("board.group.noLabel") },
          ...stale(filter.label, labels),
        ]}
      />
      <Choice
        label={t("board.filter.priority")}
        value={filter.priority ?? ""}
        onChange={(value) => {
          onChange("priority", value || null);
        }}
        options={[
          { value: "", label: t("board.filter.anyPriority") },
          ...[...TASK_PRIORITIES].reverse().map((priority) => ({
            value: priority,
            label: t(`tasks.priority.${priority}`),
          })),
        ]}
      />
      <Choice
        label={t("board.filter.due")}
        value={filter.due ?? ""}
        onChange={(value) => {
          onChange("due", value || null);
        }}
        options={[
          { value: "", label: t("board.filter.anyDue") },
          ...DUE_FILTERS.map((due) => ({ value: due, label: t(`board.dueGroup.${due}`) })),
        ]}
      />
      <Choice
        label={t("board.filter.customer")}
        value={filter.customer ?? ""}
        onChange={(value) => {
          onChange("customer", value || null);
        }}
        options={[
          { value: "", label: t("board.filter.anyCustomer") },
          ...customers.map((customer) => ({ value: customer.id, label: customer.name })),
          { value: NONE, label: t("board.group.noCustomer") },
          ...stale(filter.customer, customers),
        ]}
      />
      {fields.length > 0 ? <hr className="border-border" /> : null}
      {fields.map((field) => (
        <FieldChoice
          key={field.id}
          field={field}
          condition={filter.fields?.[field.id] ?? null}
          onChange={(condition) => {
            onFieldChange(field.id, condition);
          }}
        />
      ))}
      {canGroup ? (
        <>
          <hr className="border-border" />
          <Choice
            label={t("board.filter.groupBy")}
            value={grouping}
            onChange={(value) => {
              onChange("group", value);
            }}
            options={[
              ...GROUPINGS.map((entry) => ({
                value: entry,
                label:
                  entry === "column" && !hasColumns
                    ? t("board.grouping.plain")
                    : t(`board.grouping.${entry}`),
              })),
              // A choice among the own fields (A15) makes sections and lanes as well.
              ...fields
                .filter((field) => field.kind === "CHOICE")
                .map((field) => ({ value: fieldGrouping(field.id), label: field.name })),
            ]}
          />
        </>
      ) : null}
      {/* What takes filters off stands on the left, what keeps them on the right. */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button type="button" variant="plain" disabled={count === 0} onClick={onReset}>
          {t("board.filter.reset")}
        </Button>
        <div className="flex flex-wrap gap-2">
          {onSave && (count > 0 || grouping !== "column") ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
                onSave();
              }}
            >
              <SaveIcon aria-hidden="true" />
              {t("savedFilters.save")}
            </Button>
          ) : null}
        </div>
      </div>
    </Popup>
  );
}

/**
 * The word "Filter" and, while filters are on, how many: a number to see and the word
 * "aktiv" for screen readers, so the state is never said by a colour alone.
 */
export function FilterName({ count }: { count: number }) {
  const { t } = useTranslation();
  return (
    <>
      <span>{t("board.filter.button")}</span>
      {count > 0 ? (
        <>
          {" "}
          <span
            data-filter-count
            className="inline-grid h-5 min-w-5 place-items-center rounded-full bg-secondary px-1.5 text-xs font-semibold text-secondary-foreground"
          >
            {count}
          </span>
          {/* The gaps are text of their own: so every reader hears three words. */}{" "}
          <span className="sr-only">{t("board.filter.active")}</span>
        </>
      ) : null}
    </>
  );
}

interface FilterStatusProps {
  /** All tasks of the project: the chips name people, labels and customers from them. */
  tasks: readonly TaskSummary[];
  /** The own fields of the project (A15), for the names in their chips. */
  fields: readonly ProjectFieldInfo[];
  filter: TaskFilter;
  /** How many tasks the filter lets through, of how many. */
  shown: number;
  total: number;
  /** Takes one filter off. */
  onRemove: (key: FilterKey) => void;
  /** Takes the condition on one own field off. */
  onRemoveField: (fieldId: string) => void;
  onReset: () => void;
}

/**
 * The filters that are on, below the title (V31): one chip each with a cross that takes it
 * off, next to them "Alle entfernen" and how many tasks are left. Without a filter it takes
 * no room, but stays on the page to announce the change.
 */
export function FilterStatus({
  tasks,
  fields,
  filter,
  shown,
  total,
  onRemove,
  onRemoveField,
  onReset,
}: FilterStatusProps) {
  const { t, i18n } = useTranslation();
  const chips = [
    ...activeFilters(filter).map((key) => ({
      key,
      text: t("board.filter.chip", {
        feature: t(FEATURE[key]),
        value: valueText(key, filter, tasks, t),
      }),
      remove: () => {
        onRemove(key);
      },
    })),
    ...fieldFilters(filter).map((id) => ({
      key: `feld-${id}`,
      text: fieldFilterText(id, filter.fields?.[id] ?? WITH, fields, t, i18n.language),
      remove: () => {
        onRemoveField(id);
      },
    })),
  ];
  const keys = chips.map((chip) => chip.key);
  const active = keys.length > 0;
  const row = useRef<HTMLDivElement>(null);
  // The chip that was removed is gone: the focus goes to the one at its place, to the one
  // before it, or to the button "Filter" when none is left.
  const removedAt = useRef<number | null>(null);
  const shownKeys = keys.join(" ");
  useEffect(() => {
    const place = removedAt.current;
    if (place === null) return;
    removedAt.current = null;
    const chips = [...(row.current?.querySelectorAll<HTMLElement>("[data-filter-chip]") ?? [])];
    (
      chips[Math.min(place, chips.length - 1)] ??
      document.querySelector<HTMLElement>("[data-filter-toggle], [data-project-menu]")
    )?.focus();
  }, [shownKeys]);

  return (
    <div ref={row} className={active ? "flex flex-wrap items-center gap-2" : "sr-only"}>
      {chips.map(({ key, text, remove }, place) => (
        <button
          key={key}
          type="button"
          data-filter-chip={key}
          // A chip (design guide): neutral and round. The area to hit reaches 44 px.
          className="relative inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-well pr-2 pl-3 text-xs font-medium text-foreground before:absolute before:inset-x-0 before:-inset-y-2"
          onClick={() => {
            removedAt.current = place;
            remove();
          }}
        >
          <span className="truncate">{text}</span>
          <XIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{" "}
          <span className="sr-only">{t("board.filter.remove")}</span>
        </button>
      ))}
      {active ? (
        <Button
          type="button"
          variant="plain"
          onClick={() => {
            onReset();
            // This button goes away with the filter: the focus moves to the one that stays.
            document
              .querySelector<HTMLElement>("[data-filter-toggle], [data-project-menu]")
              ?.focus();
          }}
        >
          {t("board.filter.reset")}
        </Button>
      ) : null}
      <p role="status" className="text-muted-foreground">
        {active ? t("board.filter.count", { shown, total }) : ""}
      </p>
    </div>
  );
}
