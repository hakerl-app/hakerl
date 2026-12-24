import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { THEME_TEMPLATES } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import de from "./locales/de.json";
import en from "./locales/en.json";

interface Tree {
  [key: string]: string | Tree;
}

/** All leaf keys as dotted paths, e.g. "nav.myDay". */
function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const leaves = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      leaves.set(path, value);
    } else {
      for (const [childPath, childValue] of flatten(value, path)) leaves.set(childPath, childValue);
    }
  }
  return leaves;
}

const german = flatten(de);
const english = flatten(en);

describe("translations (J3)", () => {
  it("English is prepared with exactly the German keys", () => {
    expect([...english.keys()].sort()).toEqual([...german.keys()].sort());
  });

  it.each([
    ["de", german],
    ["en", english],
  ])("%s has no empty texts", (_language, leaves) => {
    const empty = [...leaves].filter(([, text]) => text.trim() === "").map(([key]) => key);
    expect(empty).toEqual([]);
  });

  // V23: "Archiv" means the archived tasks of a project or list. The list of archived
  // projects is called "Archivierte Projekte".
  it.each([
    ["de", german, /projektarchiv/i],
    ["en", english, /project archive/i],
  ])("%s has one word for the archived projects, not two", (_language, leaves, word) => {
    const found = [...leaves].filter(([, text]) => word.test(text)).map(([key]) => key);
    expect(found).toEqual([]);
    expect(leaves.get("projects.archived.title")).toBe(leaves.get("nav.archivedProjects"));
  });

  it("names every colour template", () => {
    for (const template of THEME_TEMPLATES) {
      expect(german.get(`templates.${template.id}`), template.id).toBe(template.name);
      expect(english.has(`templates.${template.id}`), template.id).toBe(true);
    }
  });
});

/** The source files of the interface, without tests and test helpers. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("translations are all in use (V5)", () => {
  const code = sources(join(import.meta.dirname, ".."))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  // Keys built while the app runs, e.g. `pages.${view.id}.title`: the part before the variable.
  const built = [...code.matchAll(/`([A-Za-z0-9_.]+\.)\$\{/g)].map((match) => match[1] ?? "");
  // The forms of a word by number (i18next): "tasksFound_one" is asked for as "tasksFound".
  const word = (key: string) => key.replace(/_(zero|one|two|few|many|other)$/, "");
  const used = (key: string) =>
    [`"${word(key)}"`, `'${word(key)}'`, `\`${word(key)}\``].some((quoted) =>
      code.includes(quoted),
    ) || built.some((prefix) => key.startsWith(prefix));

  it("has no German text that the code does not use", () => {
    expect([...german.keys()].filter((key) => !used(key))).toEqual([]);
  });
});

describe("the word rule (V4, design guide)", () => {
  // "entfernen" takes a detail or an assignment off, "löschen" makes a thing go away;
  // something new is "angelegt", only something that exists is "hinzugefügt".
  const wrong = [
    /(Erinnerung|Wiederholung|Fälligkeit|Uhrzeit) löschen/,
    /(Aufgabe|Unteraufgabe|Spalte|Projekt|Liste|Ordner)( in [^ ]+)? hinzufügen/,
    /Schlüssel entfernen/,
  ];
  const wrongEnglish = [
    /\bDelete (the )?(reminder|repetition|due date|time)\b/i,
    /\bAdd (a )?(task|subtask|checklist item|column|project|list|folder)\b/i,
    /\bRemove key\b/,
  ];

  it("holds for every German text", () => {
    expect([...german].filter(([, text]) => wrong.some((pattern) => pattern.test(text)))).toEqual(
      [],
    );
  });

  it("holds for every English text", () => {
    expect(
      [...english].filter(([, text]) => wrongEnglish.some((pattern) => pattern.test(text))),
    ).toEqual([]);
  });
});
