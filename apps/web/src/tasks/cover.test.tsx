import type { AttachmentInfo, BoardInfo, TaskDetails } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { makeCover } from "./cover-image";

// The cover of a card in the interface (C15, plan step 9): a button at every
// picture that can be one, the word „Titelbild“, the small copy made in the browser, and the
// picture on the card that the card can be dragged by.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const created = { creator: anna, createdAt: "2026-11-25T09:00:00.000Z" };
const file = (n: number, name: string, contentType: string): AttachmentInfo => ({
  id: ID(n),
  kind: "FILE",
  name,
  url: null,
  contentType,
  size: 1000,
  image: contentType.startsWith("image/"),
  cover: false,
  ...created,
});
const photo = file(1, "Rack.png", "image/png");
const plan = file(2, "Plan.jpg", "image/jpeg");
const gif = file(3, "Lauf.gif", "image/gif");
const pdf = file(4, "Angebot.pdf", "application/pdf");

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
  attachmentCount: 4,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [],
  attachments: [photo, plan, gif, pdf],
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

function coverApi(current: Partial<TaskDetails> = {}) {
  let shown: TaskDetails = { ...task, ...current };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: shown };
        if (call.path === `/attachments/${photo.id}/file`) return { body: "picture" };
        if (call.path === "/attachments/limits") {
          return { body: { maxBytes: 1024 * 1024, extensions: ["png", "jpg", "gif", "pdf"] } };
        }
        if (call.path === `/projects/${ID(5)}/board`) {
          const board: BoardInfo = {
            columns: [
              { id: ID(6), name: "Offen", position: 0, done: false },
              { id: ID(8), name: "Erledigt", position: 1, done: true },
            ],
            tasks: [shown],
          };
          return { body: board };
        }
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              kind: "PROJECT",
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role: shown.role,
              archivedAt: null,
              shares: [],
            },
          };
        }
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      if (call.method === "PUT" && call.path === `/attachments/${photo.id}/cover`) {
        shown = {
          ...shown,
          cover: { id: photo.id },
          attachments: shown.attachments.map((entry) => ({
            ...entry,
            cover: entry.id === photo.id,
          })),
        };
        return { body: shown };
      }
      if (call.method === "DELETE" && call.path === `/attachments/${photo.id}/cover`) {
        shown = {
          ...shown,
          cover: null,
          attachments: shown.attachments.map((entry) => ({ ...entry, cover: false })),
        };
        return { body: shown };
      }
      return undefined;
    },
  });
}

/** A canvas that draws nothing and writes blobs of the asked type, or PNG where `noWebp`. */
function fakeCanvas(options: { noWebp?: boolean; opaque?: boolean } = {}) {
  const drawn: { width: number; height: number }[] = [];
  const filled: string[] = [];
  const context = {
    drawImage: vi.fn((_image: unknown, _x: number, _y: number, width: number, height: number) => {
      drawn.push({ width, height });
    }),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray([0, 0, 0, options.opaque === false ? 0 : 255]),
    })),
    fillRect: vi.fn(),
    set fillStyle(value: string) {
      filled.push(value);
    },
    globalCompositeOperation: "source-over",
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function toBlob(
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
  ) {
    const written = type === "image/webp" && options.noWebp ? "image/png" : (type ?? "image/png");
    callback(new Blob(["small"], { type: written }));
  });
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(() => Promise.resolve({ width: 2000, height: 1000, close })),
  );
  return { drawn, filled, close };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the small copy of a cover, made in the browser (C15)", () => {
  it("draws the picture at most 640 px wide and writes WebP", async () => {
    const canvas = fakeCanvas();
    const small = await makeCover(new Blob(["x"], { type: "image/jpeg" }));
    expect(small.type).toBe("image/webp");
    expect(canvas.drawn).toEqual([{ width: 640, height: 320 }]);
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      imageOrientation: "from-image",
    });
    expect(canvas.close).toHaveBeenCalled();
  });

  it("writes JPEG on white where the browser has no WebP", async () => {
    const canvas = fakeCanvas({ noWebp: true });
    const small = await makeCover(new Blob(["x"], { type: "image/png" }));
    expect(small.type).toBe("image/jpeg");
    expect(canvas.filled).toEqual(["#ffffff"]);
  });

  it("keeps a transparent PNG as PNG", async () => {
    fakeCanvas({ opaque: false });
    const small = await makeCover(new Blob(["x"], { type: "image/png" }));
    expect(small.type).toBe("image/png");
  });
});

describe("the cover in the task (C15)", () => {
  it("offers „Als Titelbild“ only at PNG, JPEG and WebP, and only with „Bearbeiten“", async () => {
    coverApi();
    const { unmount } = renderApp(`/tasks/${ID(7)}`);
    await screen.findByRole("button", { name: "Als Titelbild: Rack.png" });
    expect(screen.getByRole("button", { name: "Als Titelbild: Plan.jpg" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByRole("button", { name: "Als Titelbild: Lauf.gif" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Als Titelbild: Angebot.pdf" })).toBeNull();
    unmount();

    coverApi({ role: "READ", attachments: [{ ...photo, cover: true }, plan] });
    renderApp(`/tasks/${ID(7)}`);
    await screen.findByText("Rack.png");
    expect(screen.queryByRole("button", { name: /^Als Titelbild/ })).toBeNull();
    // The word says which picture is the cover, for readers as well.
    const row = screen.getByText("Rack.png").closest("li");
    expect(within(row as HTMLElement).getByText("Titelbild")).toBeVisible();
  });

  it("makes the small copy and sends it; a second press takes the cover off", async () => {
    fakeCanvas();
    const user = userEvent.setup();
    const { calls } = coverApi();
    renderApp(`/tasks/${ID(7)}`);
    const button = await screen.findByRole("button", { name: "Als Titelbild: Rack.png" });
    await user.click(button);
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-pressed", "true");
    });
    const row = screen.getByText("Rack.png").closest("li");
    expect(within(row as HTMLElement).getByText("Titelbild")).toBeVisible();
    expect(calls.filter((call) => call.method !== "GET").map((call) => call.method)).toEqual([
      "PUT",
    ]);
    expect(calls.some((call) => call.path === `/attachments/${photo.id}/file`)).toBe(true);

    await user.click(button);
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-pressed", "false");
    });
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.path)).toEqual([
      `/attachments/${photo.id}/cover`,
    ]);
  });

  it("says in words when the picture cannot be made smaller", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.reject(new Error("broken"))),
    );
    const user = userEvent.setup();
    const { calls } = coverApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Als Titelbild: Rack.png" }));
    expect(
      await screen.findByText(
        "Das Bild ließ sich nicht verkleinern. Bitte ein anderes Bild wählen.",
      ),
    ).toBeVisible();
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
  });
});

describe("the cover on the card (C15)", () => {
  it("stands across the card, cannot be dragged by itself, and goes when it does not load", async () => {
    coverApi({ cover: { id: photo.id } });
    renderApp(`/projects/${ID(5)}`);
    const card = await screen.findByRole("article", { name: "Router tauschen" });
    const image = card.querySelector<HTMLImageElement>("img[data-card-cover]");
    if (!image) throw new Error("no cover");
    expect(image).toHaveAttribute("src", `/api/attachments/${photo.id}/cover`);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("draggable", "false");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveClass("h-32", "w-full", "object-cover");
    fireEvent.error(image);
    await waitFor(() => {
      expect(card.querySelector("img[data-card-cover]")).toBeNull();
    });
  });
});
