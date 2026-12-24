import { partialJson } from "@hakerl/shared";

/** A task of a project draft as far as it is written. */
export interface ArrivedTask {
  readonly titel: string;
  readonly spalte: string;
  /** Known only once the number is written to its end. */
  readonly faelligInTagen: number | null;
}

/** What has arrived of a project draft while it is written (K2). */
export interface ArrivedProject {
  readonly name: string;
  readonly spalten: readonly string[];
  readonly aufgaben: readonly ArrivedTask[];
  /** The titles of the milestones. */
  readonly meilensteine: readonly string[];
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Reads a project draft that is still being written. A task or milestone shows once its
 * title has begun. The date of a task shows once the field after it has begun: until then
 * its number may still grow ("3" may become "30").
 */
export function arrivedProject(written: string): ArrivedProject {
  const draft = record(partialJson(written)) ?? {};
  return {
    name: text(draft["name"]),
    spalten: list(draft["spalten"]).filter(
      (name): name is string => typeof name === "string" && name !== "",
    ),
    aufgaben: list(draft["aufgaben"]).flatMap((entry) => {
      const task = record(entry);
      if (!task || text(task["titel"]) === "") return [];
      const days = task["faelligInTagen"];
      return [
        {
          titel: text(task["titel"]),
          spalte: text(task["spalte"]),
          faelligInTagen: typeof days === "number" && "unteraufgaben" in task ? days : null,
        },
      ];
    }),
    meilensteine: list(draft["meilensteine"]).flatMap((entry) => {
      const title = text(record(entry)?.["titel"]);
      return title === "" ? [] : [title];
    }),
  };
}
