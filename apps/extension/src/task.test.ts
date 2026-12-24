import { describe, expect, it } from "vitest";

import { draftFromMenu, draftOf, shareFromPage, taskFromPage, TITLE_MAX } from "./task.ts";

// The task a page becomes (F7): title, note and the address of the page, by the rule of a share
// from a phone (H3).

describe("the task of a page", () => {
  it("takes the title and puts the note and then the address into the description", () => {
    expect(
      taskFromPage({
        title: "  Angebot   Router  ",
        note: "Preis prüfen\r\nbis Freitag",
        url: "https://shop.example.com/router",
      }),
    ).toEqual({
      title: "Angebot Router",
      description: "Preis prüfen\nbis Freitag\n\nhttps://shop.example.com/router",
    });
  });

  it("writes the address once when the note already holds it", () => {
    const url = "https://example.com/a";
    expect(taskFromPage({ title: "Artikel", note: `Lesen: ${url}`, url }).description).toBe(
      `Lesen: ${url}`,
    );
  });

  it("leaves out addresses that are no web pages", () => {
    expect(taskFromPage({ title: "Erweiterungen", note: "", url: "chrome://extensions" })).toEqual({
      title: "Erweiterungen",
      description: "",
    });
  });

  it("cuts a long title at a space and keeps it whole in the description", () => {
    const title = `${"Wort ".repeat(80)}Ende`;
    const task = taskFromPage({ title, note: "", url: "https://example.com" });
    expect(task.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(task.title.endsWith("…")).toBe(true);
    expect(task.description).toBe(`${title}\n\nhttps://example.com`);
  });

  it("sends the inbox what a phone shares; the server cuts the title itself", () => {
    expect(
      shareFromPage({ title: "Seite", note: " markiert ", url: "https://example.com" }),
    ).toEqual({ title: "Seite", text: "markiert", url: "https://example.com", parse: false });
    expect(shareFromPage({ title: "Seite", note: "", url: "about:blank" })).toEqual({
      title: "Seite",
      parse: false,
    });
    expect(shareFromPage({ title: "x".repeat(1500), note: "", url: "" }).title).toHaveLength(1000);
  });
});

describe("what the window shows first", () => {
  it("takes the title of the page and the selected text", () => {
    expect(
      draftOf({ title: " Kundenportal ", url: "https://portal.example", selection: " Fehler 42 " }),
    ).toEqual({ title: "Kundenportal", note: "Fehler 42", url: "https://portal.example" });
  });

  it("takes the address where the page has no title", () => {
    expect(draftOf({ title: "", url: "https://example.com/x" })).toEqual({
      title: "https://example.com/x",
      note: "",
      url: "https://example.com/x",
    });
    expect(draftOf({ url: "chrome://newtab" }).title).toBe("");
  });
});

describe("what the context menu saves", () => {
  const tab = { title: "Wiki: Router", url: "https://wiki.example/router" };

  it("saves a link with its own address, named by its text where the browser tells it", () => {
    expect(
      draftFromMenu(
        { linkUrl: "https://example.com/doc.pdf", linkText: "Handbuch", pageUrl: tab.url },
        tab,
      ),
    ).toEqual({ title: "Handbuch", note: "", url: "https://example.com/doc.pdf" });
    expect(draftFromMenu({ linkUrl: "https://example.com/doc.pdf" }, tab).title).toBe(
      "https://example.com/doc.pdf",
    );
  });

  it("saves selected text as the note of the page", () => {
    expect(draftFromMenu({ selectionText: "Port 8443 öffnen", pageUrl: tab.url }, tab)).toEqual({
      title: "Wiki: Router",
      note: "Port 8443 öffnen",
      url: "https://wiki.example/router",
    });
  });

  it("saves the page itself", () => {
    expect(draftFromMenu({ pageUrl: tab.url }, tab)).toEqual({
      title: "Wiki: Router",
      note: "",
      url: "https://wiki.example/router",
    });
  });
});
