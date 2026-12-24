import { partialJson } from "@hakerl/shared";

/** The titles of the tasks that have arrived while an answer is written (K12, K18). */
export function arrivedTitles(written: string): string[] {
  const value = partialJson(written);
  const tasks =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)["aufgaben"]
      : undefined;
  return (Array.isArray(tasks) ? tasks : []).flatMap((task: unknown) => {
    const title =
      typeof task === "object" && task !== null ? (task as Record<string, unknown>)["titel"] : "";
    return typeof title === "string" && title !== "" ? [title] : [];
  });
}
