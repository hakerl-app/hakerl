// Puts the ZIP files of the browser extension (F7) next to the app, so that the web server
// delivers them under /erweiterung/. The extension is built first (pnpm -r build does that, as
// @hakerl/web depends on @hakerl/extension).
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(web, "..", "extension", "dist");
const to = join(web, "dist", "erweiterung");
const FILES = ["hakerl-chromium.zip", "hakerl-firefox.zip"];

await mkdir(to, { recursive: true });
for (const file of FILES) {
  try {
    await copyFile(join(from, file), join(to, file));
  } catch (error) {
    console.error(
      `Die Browser-Erweiterung fehlt (${file}). Zuerst bauen: pnpm --filter @hakerl/extension build`,
    );
    throw error;
  }
}
console.log(`Erweiterung: ${FILES.map((file) => `dist/erweiterung/${file}`).join(", ")}`);
