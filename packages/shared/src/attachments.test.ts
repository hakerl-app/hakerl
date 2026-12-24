import { describe, expect, it } from "vitest";

import {
  ATTACHMENT_NAME_MAX,
  attachmentContentType,
  attachmentExtension,
  cleanFileName,
  createLinkRequestSchema,
  isInlineImage,
} from "./attachments.js";

describe("attachment file types (A10)", () => {
  it("reads the extension in lower case", () => {
    expect(attachmentExtension("Angebot.PDF")).toBe("pdf");
    expect(attachmentExtension("archiv.tar.7z")).toBe("7z");
    expect(attachmentExtension("ohne-endung")).toBe("");
    expect(attachmentExtension(".bashrc")).toBe("");
    expect(attachmentExtension("punkt.")).toBe("");
  });

  it("knows the content type of allowed files only", () => {
    expect(attachmentContentType("Foto.JPG")).toBe("image/jpeg");
    expect(attachmentContentType("Tabelle.xlsx")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    for (const name of ["seite.html", "logo.svg", "setup.exe", "skript.js", "x", "toString"]) {
      expect(attachmentContentType(name)).toBeNull();
    }
    // Names of object members are no file types.
    expect(attachmentContentType("x.constructor")).toBeNull();
    expect(attachmentContentType("x.__proto__")).toBeNull();
  });

  it("shows only common picture types inside the page", () => {
    expect(isInlineImage("image/png")).toBe(true);
    expect(isInlineImage("image/webp")).toBe(true);
    expect(isInlineImage("image/heic")).toBe(false);
    expect(isInlineImage("image/svg+xml")).toBe(false);
    expect(isInlineImage("application/pdf")).toBe(false);
    expect(isInlineImage(null)).toBe(false);
  });
});

describe("file names (A10)", () => {
  it("drops folders and control characters", () => {
    expect(cleanFileName("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(cleanFileName("C:\\Users\\anna\\Notiz.txt")).toBe("Notiz.txt");
    expect(cleanFileName("  Plan\u0000\n.pdf ")).toBe("Plan.pdf");
    expect(cleanFileName("ordner/")).toBe("");
    expect(cleanFileName("   ")).toBe("");
  });

  it("shortens long names and keeps the extension", () => {
    const name = cleanFileName(`${"a".repeat(300)}.pdf`);
    expect(name).toHaveLength(ATTACHMENT_NAME_MAX);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("links (A10)", () => {
  it("accepts web addresses and trims them", () => {
    expect(createLinkRequestSchema.parse({ url: " https://example.com/a?b=1 " })).toEqual({
      url: "https://example.com/a?b=1",
    });
    expect(
      createLinkRequestSchema.safeParse({ url: "http://intranet.example.com", title: "Wiki" })
        .success,
    ).toBe(true);
  });

  it("accepts hosts of the local network and IP addresses", () => {
    for (const url of [
      "http://192.168.1.10/",
      "http://nas:5000/freigabe",
      "http://localhost:8080/",
      "https://[::1]/status",
      "http://intranet/wiki",
    ]) {
      expect(createLinkRequestSchema.safeParse({ url }).success, url).toBe(true);
    }
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "ftp://example.com",
    "mailto:a@b.c",
    "file:///etc/passwd",
    "http://",
    "x",
  ])("refuses %s", (url) => {
    expect(createLinkRequestSchema.safeParse({ url }).success).toBe(false);
  });
});
