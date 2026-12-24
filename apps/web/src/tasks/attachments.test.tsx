import type { AttachmentInfo, TaskDetails } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { formatBytes } from "./format-bytes";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const MB = 1024 * 1024;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const created = { creator: anna, createdAt: "2026-11-25T09:00:00.000Z" };

const picture: AttachmentInfo = {
  id: ID(1),
  kind: "FILE",
  name: "Rack vorne.png",
  url: null,
  contentType: "image/png",
  size: 340 * 1024,
  image: true,
  ...created,
};
const offer: AttachmentInfo = {
  id: ID(2),
  kind: "FILE",
  name: "Angebot.pdf",
  url: null,
  contentType: "application/pdf",
  size: 2.4 * MB,
  image: false,
  ...created,
};
const wiki: AttachmentInfo = {
  id: ID(3),
  kind: "LINK",
  name: "Anleitung im Wiki",
  url: "https://wiki.example.com/router?id=7",
  contentType: null,
  size: null,
  image: false,
  ...created,
};

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 3,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [],
  attachments: [picture, offer, wiki],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: false,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

function taskApi(
  current: Partial<TaskDetails> = {},
  onChange?: (call: MockCall) => { status?: number; body?: unknown } | undefined,
) {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...current } };
        if (call.path === "/attachments/limits") {
          return { body: { maxBytes: MB, extensions: ["pdf", "png", "txt"] } };
        }
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [{ ...task, ...current }],
            },
          };
        }
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role: current.role ?? "OWNER",
              shares: [],
            },
          };
        }
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      return onChange?.(call) ?? { body: { ...task, ...current } };
    },
  });
}

const sent = (calls: MockCall[]) =>
  calls
    .filter((call) => call.method !== "GET")
    .map(
      (call) => `${call.method} ${call.path}${call.body ? ` ${JSON.stringify(call.body)}` : ""}`,
    );

/** Lets promises and timers that are already under way finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const file = (name: string, bytes = 10, type = "") =>
  new File([new Uint8Array(bytes)], name, { type });

describe("attachments in the task view (A10)", () => {
  it("shows pictures, files and links, each with its own way to open", async () => {
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const section = await screen.findByRole("region", { name: "Anhänge" });

    // jsdom joins the parts of a name without spaces; browsers put one between them.
    const image = within(section).getByRole("link", { name: /^Bild öffnen:\s*Rack vorne\.png/ });
    expect(image).toHaveAttribute("href", `/api/attachments/${ID(1)}/file`);
    expect(image).toHaveAttribute("target", "_blank");
    expect(image.querySelector("img")).toHaveAttribute("src", `/api/attachments/${ID(1)}/file`);
    expect(image).toHaveTextContent("340 kB");

    const download = within(section).getByRole("link", { name: /^Herunterladen:\s*Angebot\.pdf/ });
    expect(download).toHaveAttribute("href", `/api/attachments/${ID(2)}/file`);
    expect(download).toHaveAttribute("download", "Angebot.pdf");
    expect(download).toHaveTextContent("2,4 MB");

    const link = within(section).getByRole("link", { name: /^Link öffnen:\s*Anleitung im Wiki/ });
    expect(link).toHaveAttribute("href", "https://wiki.example.com/router?id=7");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent("wiki.example.com");
    expect(link).toHaveAccessibleName(/öffnet in neuem Tab/);

    expect(await within(section).findByText(/Höchstens 1 MB je Datei/)).toBeInTheDocument();
  });

  it("uploads the chosen files one after the other", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const input = await screen.findByLabelText("Dateien hochladen");
    await waitFor(() => {
      expect(input).toHaveAttribute("accept", ".pdf,.png,.txt");
    });
    await user.upload(input, [file("Plan A.pdf"), file("Notiz.txt")]);
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `POST /tasks/${ID(7)}/attachments?name=Plan%20A.pdf`,
        `POST /tasks/${ID(7)}/attachments?name=Notiz.txt`,
      ]);
    });
  });

  it("does not send a file the server would refuse, and says why", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const input = await screen.findByLabelText("Dateien hochladen");
    await screen.findByText(/Höchstens 1 MB je Datei/);
    const section = screen.getByRole("region", { name: "Anhänge" });

    await user.upload(input, file("setup.exe"));
    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "setup.exe: Dieser Dateityp ist nicht erlaubt.",
    );
    await user.upload(input, file("gross.pdf", MB + 1));
    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "gross.pdf: Die Datei ist zu groß. Erlaubt sind höchstens 1 MB.",
    );
    expect(sent(calls)).toEqual([]);
  });

  it("shows the refusal of the server", async () => {
    const user = userEvent.setup();
    taskApi({}, () => ({
      status: 413,
      body: { statusCode: 413, code: "FILE_TOO_LARGE", message: "x", maxBytes: 25 * MB },
    }));
    renderApp(`/tasks/${ID(7)}`);
    await user.upload(await screen.findByLabelText("Dateien hochladen"), file("Plan.pdf"));
    await waitFor(() => {
      expect(
        within(screen.getByRole("region", { name: "Anhänge" })).getByRole("alert"),
      ).toHaveTextContent("Die Datei ist zu groß. Erlaubt sind höchstens 25 MB.");
    });
  });

  it("turns a picture from the clipboard into an attachment", async () => {
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await screen.findByLabelText("Dateien hochladen");
    fireEvent.paste(document, {
      clipboardData: { files: [file("image.png", 10, "image/png")] },
    });
    await waitFor(() => {
      expect(sent(calls)).toHaveLength(1);
    });
    expect(decodeURIComponent(sent(calls)[0] ?? "")).toMatch(
      new RegExp(`^POST /tasks/${ID(7)}/attachments\\?name=Eingefügtes Bild .+\\.png$`),
    );
    // Text in the clipboard is left alone: after these two pastes and a real one, exactly
    // the real one has added a request.
    fireEvent.paste(document, { clipboardData: { files: [], types: ["text/plain"] } });
    fireEvent.paste(document, {
      clipboardData: { files: [file("notiz.txt", 10, "text/plain")], types: ["Files"] },
    });
    fireEvent.paste(document, {
      clipboardData: { files: [file("image.png", 10, "image/png")], types: ["Files"] },
    });
    await waitFor(() => {
      expect(sent(calls)).toHaveLength(2);
    });
    await settle();
    expect(sent(calls)).toHaveLength(2);
  });

  it("lets text go into a text field when the clipboard also carries a picture of it", async () => {
    // Excel and PowerPoint copy cells as text and as a picture at the same time.
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Link hinzufügen" }));
    const linkTitle = await screen.findByRole("textbox", { name: "Titel (optional)" });
    const both = {
      files: [file("image.png", 10, "image/png")],
      types: ["text/plain", "text/html", "Files"],
    };
    const notPrevented = fireEvent.paste(linkTitle, { clipboardData: both });
    await settle();
    // The browser pastes the text; nothing is uploaded.
    expect(notPrevented).toBe(true);
    expect(sent(calls)).toEqual([]);

    // The same clipboard pasted outside a text field becomes an attachment.
    const prevented = !fireEvent.paste(document.body, { clipboardData: both });
    expect(prevented).toBe(true);
    await waitFor(() => {
      expect(sent(calls)).toHaveLength(1);
    });
    // A picture alone goes to the attachments also from within a text field.
    fireEvent.paste(linkTitle, {
      clipboardData: { files: [file("image.png", 10, "image/png")], types: ["Files"] },
    });
    await waitFor(() => {
      expect(sent(calls)).toHaveLength(2);
    });
  });

  it("names every file that could not be uploaded, not only the last one", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { calls } = taskApi({}, (call) =>
      call.path.includes("Kaputt")
        ? { status: 415, body: { statusCode: 415, code: "FILE_TYPE_NOT_ALLOWED", message: "x" } }
        : undefined,
    );
    renderApp(`/tasks/${ID(7)}`);
    const input = await screen.findByLabelText("Dateien hochladen");
    await screen.findByText(/Höchstens 1 MB je Datei/);
    await user.upload(input, [
      file("Kaputt.png"),
      file("setup.exe"),
      file("Gut.pdf"),
      file("gross.pdf", MB + 1),
    ]);
    const section = screen.getByRole("region", { name: "Anhänge" });
    await waitFor(() => {
      expect(sent(calls)).toHaveLength(2);
    });
    await waitFor(() => {
      expect(within(section).getByRole("alert").textContent).toBe(
        [
          "Kaputt.png: Dieser Dateityp ist nicht erlaubt.",
          "setup.exe: Dieser Dateityp ist nicht erlaubt.",
          "gross.pdf: Die Datei ist zu groß. Erlaubt sind höchstens 1 MB.",
        ].join("\n"),
      );
    });
    // The good file went through.
    expect(sent(calls)).toEqual([
      `POST /tasks/${ID(7)}/attachments?name=Kaputt.png`,
      `POST /tasks/${ID(7)}/attachments?name=Gut.pdf`,
    ]);
  });

  it("adds a link and completes the address", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    // The form is closed until "Link hinzufügen" asks for it (U12); the focus goes into it.
    const opener = await screen.findByRole("button", { name: "Link hinzufügen" });
    expect(screen.queryByRole("textbox", { name: "Adresse des Links" })).not.toBeInTheDocument();
    await user.click(opener);
    expect(screen.getByRole("textbox", { name: "Adresse des Links" })).toHaveFocus();
    // "Abbrechen" closes it and gives the focus back.
    await user.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("textbox", { name: "Adresse des Links" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link hinzufügen" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Link hinzufügen" }));
    const add = screen.getByRole("button", { name: "Link hinzufügen" });
    expect(add).toBeDisabled();
    await user.type(
      screen.getByRole("textbox", { name: "Adresse des Links" }),
      "wiki.example.com/x",
    );
    await user.type(screen.getByRole("textbox", { name: "Titel (optional)" }), "Wiki");
    await user.click(add);
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `POST /tasks/${ID(7)}/links {"url":"https://wiki.example.com/x","title":"Wiki"}`,
      ]);
    });
    // Added: the form closes again, the focus is back on the button; opened again, it is empty.
    await waitFor(() => {
      expect(screen.queryByRole("textbox", { name: "Adresse des Links" })).not.toBeInTheDocument();
    });
    const again = screen.getByRole("button", { name: "Link hinzufügen" });
    expect(again).toHaveFocus();
    await user.click(again);
    expect(screen.getByRole("textbox", { name: "Adresse des Links" })).toHaveValue("");
  });

  it("removes an attachment only after a second step", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Löschen: Angebot.pdf" }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Wirklich löschen" }));
    expect(sent(calls)).toEqual([`DELETE /attachments/${ID(2)}`]);
  });

  it("is read-only for a reader, and pasting does nothing", async () => {
    const { calls } = taskApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const section = await screen.findByRole("region", { name: "Anhänge" });
    expect(within(section).getAllByRole("link")).toHaveLength(3);
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(section).queryByLabelText("Dateien hochladen")).not.toBeInTheDocument();
    fireEvent.paste(document, {
      clipboardData: { files: [file("image.png", 10, "image/png")], types: ["Files"] },
    });
    // Time for an upload to start, if the page wrongly began one.
    await settle();
    expect(sent(calls)).toEqual([]);
  });

  it("says when there is nothing, to readers; who may add something sees the button (V69)", async () => {
    taskApi({ attachments: [], attachmentCount: 0 });
    const { unmount } = renderApp(`/tasks/${ID(7)}`);
    let section = await screen.findByRole("region", { name: "Anhänge" });
    expect(within(section).getByLabelText("Dateien hochladen")).toBeInTheDocument();
    expect(within(section).queryByText("Keine Anhänge.")).not.toBeInTheDocument();
    unmount();

    taskApi({ attachments: [], attachmentCount: 0, role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    section = await screen.findByRole("region", { name: "Anhänge" });
    expect(within(section).getByText("Keine Anhänge.")).toBeInTheDocument();
  });
});

describe("task list row (A10)", () => {
  it("counts the attachments in words for screen readers", async () => {
    taskApi();
    renderApp(`/projects/${ID(5)}`);
    const row = (await screen.findByRole("link", { name: /Router tauschen/ })).closest("li");
    expect(within(row as HTMLElement).getByText("3 Anhänge")).toBeInTheDocument();
  });
});

describe("formatBytes", () => {
  const plain = (bytes: number, locale = "de") => formatBytes(bytes, locale).replace(/\s/g, " ");

  it("chooses a unit people can read", () => {
    expect(plain(512)).toBe("512 Byte");
    expect(plain(340 * 1024)).toBe("340 kB");
    expect(plain(2.44 * MB)).toBe("2,4 MB");
    expect(plain(2.44 * MB, "en")).toBe("2.4 MB");
  });
});
