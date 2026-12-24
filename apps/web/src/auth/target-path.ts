import { HOME_PATH } from "@/layout/navigation";

/** Where to go after signing in: the page the user wanted, if it was inside the app. */
export function targetPath(state: unknown): string {
  const from =
    typeof state === "object" && state !== null && "from" in state ? state.from : undefined;
  return typeof from === "string" && from.startsWith("/") && !from.startsWith("//")
    ? from
    : HOME_PATH;
}
