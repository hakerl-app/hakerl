import {
  addDays,
  type BoardInfo,
  dateInZone,
  type ProjectInfo,
  type TaskDetails,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Quick entry (B4) in the interface: "Neue Aufgabe" and the lines of a list and a column read
// day, time, #Projekt, @Person and !Priorität, show them as chips and send them along.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(30), name: "Max Steiner", initials: "MS" };
const project = (id: string, name: string): ProjectInfo => ({
  id,
  name,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  parentId: null,
});
const kundeX = project(ID(5), "KundeX");
const board: BoardInfo = {
  columns: [{ id: ID(60), name: "Offen", position: 0, done: false }],
  tasks: [],
};
const task = (projectId: string, body: object) =>
  ({
    id: ID(8),
    projectId,
    columnId: ID(60),
    title: "x",
    done: false,
    position: 0,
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
    ...body,
  }) as unknown as TaskDetails;

function quickApi() {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [kundeX] };
        if (call.path === `/projects/${kundeX.id}`) return { body: { ...kundeX, shares: [] } };
        if (call.path.endsWith("/board")) return { body: board };
        if (call.path === `/projects/${kundeX.id}/people`) return { body: [anna, max] };
        if (call.path.endsWith("/people") || call.path === "/customers?status=ACTIVE") {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path.endsWith("/tasks")) {
        const projectId = call.path.split("/")[2] ?? "";
        return { status: 201, body: task(projectId, call.body as object) };
      }
      return undefined;
    },
  });
}

const tomorrow = () => addDays(dateInZone(new Date(), TEST_USER.timezone), 1);

describe("quick entry (B4)", () => {
  it("reads the example of the specification in „Neue Aufgabe“ and sends what it found", async () => {
    const user = userEvent.setup();
    const { calls } = quickApi();
    renderApp("/planned");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await user.type(field, "morgen 9 Uhr Angebot schicken #KundeX !hoch");
    // What it understood stands as chips, each one can be turned down.
    await waitFor(() => {
      expect(
        [...dialog.querySelectorAll("[data-quick-part]")].map((chip) =>
          chip.getAttribute("data-quick-part"),
        ),
      ).toEqual(["day", "time", "project", "priority"]);
    });
    expect(
      within(dialog).getByRole("button", { name: /„#KundeX“ nicht erkennen/ }),
    ).toHaveTextContent("KundeX");
    // The project named in the line is where the task goes.
    expect(dialog).toHaveAccessibleDescription(/KundeX/);
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/projects/${kundeX.id}/tasks`,
        body: {
          title: "Angebot schicken",
          due: { date: tomorrow(), time: "09:00" },
          priority: "HIGH",
        },
      });
    });
  });

  it("keeps a part in the title when it is turned down", async () => {
    const user = userEvent.setup();
    const { calls } = quickApi();
    renderApp("/planned");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await user.type(field, "Ideen für morgen sammeln");
    await user.click(
      await within(dialog).findByRole("button", { name: /„morgen“ nicht erkennen/ }),
    );
    expect(dialog.querySelectorAll("[data-quick-part]")).toHaveLength(0);
    expect(field).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/projects/${TEST_INBOX.id}/tasks`,
        body: { title: "Ideen für morgen sammeln" },
      });
    });
  });

  it("assigns a person of the project from the line of a list, and asks for the people only then", async () => {
    const user = userEvent.setup();
    const { calls } = quickApi();
    renderApp(`/projects/${kundeX.id}?ansicht=liste`);
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    await user.type(field, "Rückruf");
    expect(calls.some((call) => call.path.endsWith("/people"))).toBe(false);
    await user.type(field, " @max !niedrig");
    await waitFor(() => {
      expect(document.querySelectorAll("[data-quick-part]")).toHaveLength(2);
    });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/projects/${kundeX.id}/tasks`,
        body: { title: "Rückruf", priority: "LOW", assigneeIds: [max.id] },
      });
    });
    // "#Projekt" means nothing in a list: the place is the list.
    await user.type(field, "Logo #KundeX{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/projects/${kundeX.id}/tasks`,
        body: { title: "Logo #KundeX" },
      });
    });
  });
});
