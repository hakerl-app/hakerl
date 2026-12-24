import type { AiSource } from "@hakerl/shared";
import type { TFunction } from "i18next";

/** What the user keeps of a plan for the description; null or empty means "left out". */
export interface PlanText {
  readonly summary: string | null;
  /** One point per entry. */
  readonly prerequisites: readonly string[] | null;
  readonly risks: readonly string[] | null;
  readonly fallback: string | null;
  readonly effort: string | null;
  /** Hints of the steps that are kept, when the hints are kept too. */
  readonly hints: readonly { readonly title: string; readonly hint: string }[];
  /** The pages the AI has used (K10). */
  readonly sources?: readonly AiSource[];
}

/** The points of a text field with one point per line: no empty ones, no list signs. */
export function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter((line) => line !== "");
}

/** A link in Markdown whose text and address cannot end it early. */
const markdownLink = ({ title, url }: AiSource) =>
  `[${title.replace(/[\\[\]*_`<>]/g, "\\$&")}](<${url.replaceAll("<", "%3C").replaceAll(">", "%3E")}>)`;

/**
 * The section a plan adds to the description of a task (K1, K5), as Markdown. Only the
 * parts that are kept and not empty appear; without any of them the result is empty.
 */
export function planDescription(t: TFunction, plan: PlanText): string {
  const list = (points: readonly string[]) => points.map((point) => `- ${point}`).join("\n");
  const prerequisites = plan.prerequisites?.filter((point) => point.trim() !== "") ?? [];
  const risks = plan.risks?.filter((point) => point.trim() !== "") ?? [];
  const hints = plan.hints.filter((entry) => entry.title.trim() !== "" && entry.hint.trim() !== "");
  const parts = [
    plan.summary?.trim() ?? "",
    prerequisites.length > 0 ? `**${t("ai.plan.prerequisites")}**\n\n${list(prerequisites)}` : "",
    risks.length > 0 ? `**${t("ai.plan.risks")}**\n\n${list(risks)}` : "",
    plan.fallback?.trim() ? `**${t("ai.plan.fallback")}**\n\n${plan.fallback.trim()}` : "",
    plan.effort?.trim() ? `**${t("ai.plan.effort")}:** ${plan.effort.trim()}` : "",
    hints.length > 0
      ? `**${t("ai.plan.hints")}**\n\n${list(hints.map((entry) => `${entry.title.trim()}: ${entry.hint.trim()}`))}`
      : "",
    plan.sources?.length
      ? `**${t("ai.plan.sources")}**\n\n${list(plan.sources.map(markdownLink))}`
      : "",
  ].filter((part) => part !== "");
  return parts.length === 0 ? "" : [`## ${t("ai.plan.heading")}`, ...parts].join("\n\n");
}
