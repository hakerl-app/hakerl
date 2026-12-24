import type { ColumnInfo, ProjectFieldInfo, TaskSummary } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { isFieldColumn, isSummed, orderedColumns, type ShownColumn } from "@/board/table-columns";
import { columnLabel, fieldCellText, sumText } from "@/board/table-text";
import { formatDuration } from "@/lib/duration";
import { describeDue } from "@/tasks/due";

/**
 * The table of a project on paper (B9, plan step 14): a real table with the
 * columns the table shows and its order, text that wraps and nothing that scrolls. It is
 * printed across the page (`@page wide`).
 */
export function PrintTable({
  rows,
  choice,
  columns,
  fields,
}: {
  rows: readonly TaskSummary[];
  /** The columns the table shows in this browser. */
  choice: readonly ShownColumn[];
  columns: readonly ColumnInfo[];
  /** The own fields of the project (A15). */
  fields: readonly ProjectFieldInfo[];
}) {
  const { t, i18n } = useTranslation();
  const shown = orderedColumns(choice, fields);
  const user = useUser();
  const day = (value: string | null | undefined) =>
    value
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(`${value}T00:00:00Z`),
        )
      : "";
  const cell = (task: TaskSummary, column: ShownColumn): string => {
    if (isFieldColumn(column)) return fieldCellText(task, column, fields, i18n.language);
    switch (column) {
      case "done":
        return task.done ? t("print.done") : t("print.open");
      case "column":
        return columns.find((entry) => entry.id === task.columnId)?.name ?? "";
      case "assignees":
        return task.assignees.map((person) => person.name).join(", ");
      case "start":
        return day(task.startDate);
      case "due":
        return describeDue(task, new Date(), user.timezone, i18n.language, t)?.text ?? "";
      case "deadline":
        return day(task.deadline);
      case "priority":
        return task.priority === "NONE" ? "" : t(`tasks.priority.${task.priority}`);
      case "labels":
        return task.labels.map((label) => label.name).join(", ");
      case "customer":
        return task.customer?.name ?? "";
      case "subtasks":
        return task.subtaskCount > 0
          ? `${String(task.subtaskDoneCount)}/${String(task.subtaskCount)}`
          : "";
      case "progress":
        return task.progress === undefined ? "" : `${String(task.progress)} %`;
      case "estimate":
        return task.estimateMinutes ? formatDuration(task.estimateMinutes, t) : "";
      case "logged":
        return task.loggedMinutes ? formatDuration(task.loggedMinutes, t) : "";
      case "comments":
        return task.commentCount > 0 ? String(task.commentCount) : "";
      case "attachments":
        return task.attachmentCount > 0 ? String(task.attachmentCount) : "";
    }
  };
  return (
    <table
      data-print-table
      className="w-full table-fixed border-collapse text-sm [overflow-wrap:anywhere] [page:wide]"
    >
      <thead>
        <tr className="border-b-2 text-left">
          <th scope="col" className="py-1.5 pr-3 font-semibold">
            {t("board.table.head.title")}
          </th>
          {shown.map((column) => (
            <th key={column} scope="col" className="py-1.5 pr-3 font-semibold">
              {columnLabel(column, fields, t)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((task) => (
          <tr key={task.id} className="border-b align-top break-inside-avoid">
            <td className="py-1.5 pr-3 font-medium break-words">{task.title}</td>
            {shown.map((column) => (
              <td key={column} className="py-1.5 pr-3 break-words">
                {cell(task, column)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {/* The sums of the printed rows (A16, A15), when a column adds up. */}
      {shown.some((column) => isSummed(column, fields)) ? (
        <tfoot>
          <tr className="border-t-2 font-semibold">
            <th scope="row" className="py-1.5 pr-3 text-left">
              {t("board.table.sum")}
            </th>
            {shown.map((column) => (
              <td key={column} className="py-1.5 pr-3">
                {isSummed(column, fields) ? sumText(rows, column, t, i18n.language) : ""}
              </td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}
