import { createRequire } from "node:module";

/**
 * The version of Hakerl that runs, from the package.json of the API (one level above `src`
 * and `dist`). Read once.
 */
export const APP_VERSION: string = (
  createRequire(import.meta.url)("../../package.json") as { version: string }
).version;
