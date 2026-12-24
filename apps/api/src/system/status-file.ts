import { readFile } from "node:fs/promises";

/**
 * A file as the scripts on the host write it (update/status): one "key=value" per line. An
 * empty value is null. Null when there is no such file.
 */
export async function readStatusFile(path: string): Promise<Record<string, string | null> | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return null;
  }
  return Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => {
        const at = line.indexOf("=");
        const value = line.slice(at + 1);
        return [line.slice(0, at), value === "" ? null : value];
      }),
  );
}
