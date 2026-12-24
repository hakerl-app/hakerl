import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { type BrowserTarget, localeMessages, manifest } from "../src/manifest.ts";
import { tokensCss } from "./tokens.ts";
import { zip } from "./zip.ts";

/**
 * Builds the extension (F7) twice: dist/chromium for Chrome and Edge, dist/firefox for
 * Firefox, and a ZIP file of each next to them (hakerl-chromium.zip, hakerl-firefox.zip).
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const TARGETS: readonly BrowserTarget[] = ["chromium", "firefox"];

async function filesBelow(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await filesBelow(path)));
    else found.push(path);
  }
  return found.sort();
}

async function put(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

async function main(): Promise<void> {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
    version: string;
  };
  const tokens = JSON.parse(
    await readFile(join(root, "..", "..", "design", "tokens.json"), "utf8"),
  ) as unknown;
  const css = `${tokensCss(tokens)}\n${await readFile(join(root, "static", "ui.css"), "utf8")}`;
  const messages = localeMessages();
  await rm(dist, { recursive: true, force: true });

  for (const target of TARGETS) {
    const out = join(dist, target);
    await build({
      entryPoints: ["background", "popup", "options"].map((name) =>
        join(root, "src", `${name}.ts`),
      ),
      outdir: out,
      bundle: true,
      // Classic scripts: a service worker in Chrome, a background script in Firefox.
      format: "iife",
      target: ["chrome120", "firefox140"],
      legalComments: "none",
      logLevel: "warning",
    });
    for (const page of ["popup.html", "options.html"]) {
      await put(join(out, page), await readFile(join(root, "static", page)));
    }
    await put(join(out, "ui.css"), css);
    for (const icon of await readdir(join(root, "icons"))) {
      await put(join(out, "icons", icon), await readFile(join(root, "icons", icon)));
    }
    for (const [language, entries] of Object.entries(messages)) {
      await put(
        join(out, "_locales", language, "messages.json"),
        `${JSON.stringify(entries, null, 2)}\n`,
      );
    }
    await put(
      join(out, "manifest.json"),
      `${JSON.stringify(manifest(target, pkg.version), null, 2)}\n`,
    );

    const entries = await Promise.all(
      (await filesBelow(out)).map(async (path) => ({
        name: relative(out, path).split(sep).join("/"),
        data: await readFile(path),
      })),
    );
    await writeFile(join(dist, `hakerl-${target}.zip`), zip(entries));
  }
  console.log(
    `Erweiterung ${pkg.version}: ${TARGETS.map((t) => `dist/hakerl-${t}.zip`).join(", ")}`,
  );
}

await main();
