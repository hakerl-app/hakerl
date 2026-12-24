import { z } from "zod";

/**
 * The Teams channel of a project (D10): a Teams workflow takes the messages at its address
 * ("Workflows", which take Adaptive Cards; the old Office 365 connectors are switched off).
 */

/**
 * The hosts a webhook address may end in: the one place that names them. Any other address
 * is refused, so that no owner can make the server send requests to an inner address (SSRF).
 */
export const TEAMS_WEBHOOK_HOST_SUFFIXES = [".logic.azure.com", ".api.powerplatform.com"] as const;

/** Whether an address is https, on port 443, at a host of Teams workflows. */
export function isTeamsWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return TEAMS_WEBHOOK_HOST_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length,
  );
}

/** GET /api/projects/:id/teams: whether the project has a channel. Never the address. */
export interface TeamsChannelInfo {
  readonly configured: boolean;
  /** The last four characters of the address, to recognise it. */
  readonly hint: string | null;
  readonly setAt: string | null;
}

/** PUT /api/projects/:id/teams. */
export const setTeamsChannelSchema = z.strictObject({
  url: z
    .string()
    .trim()
    .max(2048)
    .refine(isTeamsWebhookUrl, "An address of a Teams workflow, with https"),
});
export type SetTeamsChannelRequest = z.infer<typeof setTeamsChannelSchema>;
