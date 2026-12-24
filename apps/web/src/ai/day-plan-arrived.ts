import { type AiDayPlan, firstSentences, partialJson, type ViewTask } from "@hakerl/shared";

/**
 * The greeting of a day plan while it is written (K17), once it is complete: the answer has
 * gone on to the tasks. Cut to three sentences as the server does with the finished answer.
 */
export function arrivedGreeting(written: string): string | null {
  const value = partialJson(written);
  if (typeof value !== "object" || value === null || !("reihenfolge" in value)) return null;
  const greeting = (value as Record<string, unknown>)["begruessung"];
  return typeof greeting === "string" ? firstSentences(greeting) : null;
}

/**
 * What has arrived of a day plan while it is written (K4), in the form of the finished one.
 * The answer names tasks by their number in the list that came ahead of it (the context,
 * AiDayPlanContext): number 1 is the first task there.
 *
 * An entry shows once its reason has begun: only then its number is written to the end
 * ("1" may still become "12"). Numbers that name no task, and repeats, are left out, as the
 * server does with the finished answer.
 */
export function arrivedDayPlan(written: string, context: unknown): AiDayPlan["entries"] {
  const known =
    typeof context === "object" && context !== null && "tasks" in context ? context.tasks : [];
  const tasks = (Array.isArray(known) ? known : []) as ViewTask[];
  const value = partialJson(written);
  const list =
    typeof value === "object" && value !== null && "reihenfolge" in value ? value.reihenfolge : [];
  const seen = new Set<number>();
  return (Array.isArray(list) ? list : []).flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { aufgabe, begruendung } = entry as Record<string, unknown>;
    if (typeof aufgabe !== "number" || typeof begruendung !== "string") return [];
    const task = tasks[aufgabe - 1];
    if (!task || seen.has(aufgabe)) return [];
    seen.add(aufgabe);
    return [{ task, reason: begruendung }];
  });
}
