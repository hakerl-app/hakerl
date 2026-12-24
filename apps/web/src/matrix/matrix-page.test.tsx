import type { TaskSummary, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The Eisenhower matrix in the interface (B10, plan step 11): four fields by
// star and priority "Hoch", "Einordnen in" with the way back, and the star that moves a task.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000004${String(n).padStart(2, "0")}`;

const row = (n: number, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id: ID(n),
  projectId: ID(90),
  columnId: ID(91),
  title,
  done: false,
  position: n,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  projectName: "Kunden-Onboarding",
  projectColor: "blau",
  role: "EDIT",
  ...extra,
});

const start = [
  row(1, "Server brennt", { starred: true, priority: "HIGH" }),
  row(2, "Strategie schreiben", { starred: true, priority: "LOW" }),
  row(3, "Anruf zurück", { priority: "HIGH" }),
  row(4, "Ordner sortieren"),
  row(5, "Nur lesen", { role: "READ" }),
];

function matrixApi(tasks: readonly ViewTask[] = start) {
  let rows = [...tasks];
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET" && call.path === "/views/matrix") return { body: rows };
      if (call.method === "PATCH" && call.path.startsWith("/tasks/")) {
        const id = call.path.slice("/tasks/".length);
        rows = rows.map((entry) =>
          entry.id === id ? { ...entry, ...(call.body as Partial<TaskSummary>) } : entry,
        );
        return { body: { ...rows.find((entry) => entry.id === id), description: "" } };
      }
      return undefined;
    },
  });
}

const field = (name: string) => screen.getByRole("region", { name: new RegExp(`^${name}`) });
const titlesIn = (name: string) =>
  within(field(name))
    .queryAllByRole("link")
    .map((link) => link.textContent)
    .filter((text) => !text.includes("Kunden-Onboarding") || true);
const patches = (calls: readonly MockCall[]) =>
  calls.filter((call) => call.method === "PATCH").map((call) => call.body);

describe("the Eisenhower matrix (B10)", () => {
  it("puts every open task into its field, says both properties in words, and keeps an empty field", async () => {
    matrixApi(start.filter((entry) => entry.title !== "Ordner sortieren" && entry.role === "EDIT"));
    renderApp("/matrix");
    expect(
      await screen.findByText("Wichtig heißt: mit Stern. Dringend heißt: Priorität Hoch."),
    ).toBeVisible();
    await screen.findByText("Server brennt");
    expect(
      screen
        .getAllByRole("region")
        .filter((region) => region.hasAttribute("data-quadrant"))
        .map((region) => region.getAttribute("data-quadrant")),
    ).toEqual(["now", "plan", "delegate", "later"]);
    expect(within(field("Sofort tun")).getByText("Server brennt")).toBeVisible();
    expect(within(field("Sofort tun")).getByText("Wichtig · dringend")).toBeVisible();
    expect(within(field("Planen")).getByText("Strategie schreiben")).toBeVisible();
    expect(within(field("Abgeben")).getByText("Anruf zurück")).toBeVisible();
    expect(within(field("Später")).getByText("Nichts hier.")).toBeVisible();
    expect(within(field("Später")).getByText("Nicht wichtig · nicht dringend")).toBeVisible();
    // Two columns only where the room is wide enough.
    expect(field("Sofort tun").parentElement).toHaveClass("grid-cols-1", "@[45rem]:grid-cols-2");
    // The row names the project, with its colour.
    expect(within(field("Sofort tun")).getByText("Kunden-Onboarding")).toBeVisible();
    expect(titlesIn("Sofort tun").length).toBeGreaterThan(0);
  });

  it("places a task with „Einordnen in“, says what changed, and goes back with „Rückgängig“", async () => {
    const user = userEvent.setup();
    const { calls } = matrixApi();
    renderApp("/matrix");
    const menu = await screen.findByRole("button", { name: "Einordnen: Ordner sortieren" });
    await user.click(menu);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "Sofort tun",
      "Planen",
      "Abgeben",
      "Später",
    ]);
    expect(items[3]).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Sofort tun" }));

    await waitFor(() => {
      expect(within(field("Sofort tun")).getByText("Ordner sortieren")).toBeVisible();
    });
    expect(patches(calls)).toEqual([{ starred: true, priority: "HIGH" }]);
    // The keyboard follows the row into its new field.
    await waitFor(() => {
      expect(
        within(field("Sofort tun")).getByRole("button", { name: "Einordnen: Ordner sortieren" }),
      ).toHaveFocus();
    });
    const notice = (
      await screen.findByText("„Ordner sortieren“ in „Sofort tun“: Stern gesetzt, Priorität Hoch.")
    ).closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(patches(calls)).toEqual([
        { starred: true, priority: "HIGH" },
        { starred: false, priority: "NONE" },
      ]);
    });
    await waitFor(() => {
      expect(within(field("Später")).getByText("Ordner sortieren")).toBeVisible();
    });
  });

  it("turns „Hoch“ into „Mittel“ for „Planen“, and the star moves a task as well", async () => {
    const user = userEvent.setup();
    const { calls } = matrixApi();
    renderApp("/matrix");
    await user.click(await screen.findByRole("button", { name: "Einordnen: Server brennt" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Planen" }));
    await waitFor(() => {
      expect(within(field("Planen")).getByText("Server brennt")).toBeVisible();
    });
    expect(await screen.findByText("„Server brennt“ in „Planen“: Priorität Mittel.")).toBeVisible();

    // The star of "Anruf zurück": important now, so "Sofort tun".
    await user.click(
      within(field("Abgeben")).getByRole("button", {
        name: /Anruf zurück.*wichtig|wichtig.*Anruf zurück/i,
      }),
    );
    await waitFor(() => {
      expect(within(field("Sofort tun")).getByText("Anruf zurück")).toBeVisible();
    });
    expect(patches(calls)).toEqual([{ priority: "MEDIUM" }, { starred: true }]);
    expect(await screen.findByText("„Anruf zurück“ in „Sofort tun“: Stern gesetzt.")).toBeVisible();
  });

  it("offers „Einordnen“ only where the user may change the task", async () => {
    matrixApi();
    renderApp("/matrix");
    await screen.findByText("Nur lesen");
    expect(screen.queryByRole("button", { name: "Einordnen: Nur lesen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Einordnen: Server brennt" })).toBeVisible();
  });

  it("shows the empty state without any open task", async () => {
    matrixApi([]);
    renderApp("/matrix");
    expect(await screen.findByRole("heading", { name: "Keine offenen Aufgaben" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Neue Aufgabe" })).toBeVisible();
    expect(screen.queryByRole("region", { name: /^Sofort tun/ })).toBeNull();
  });
});
