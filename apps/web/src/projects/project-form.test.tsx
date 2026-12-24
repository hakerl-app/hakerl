import type {
  FormRequestDone,
  FormView,
  ProjectDetails,
  ProjectFormInfo,
  SaveFormRequest,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// The form of a project (E5): set up in the settings of the project, filled in on its own page
// /forms/:token. The rules on the server: apps/api/test/forms.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000006${String(n).padStart(2, "0")}`;
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const lena = { id: ID(2), name: "Lena Berg", initials: "LB" };
const project: ProjectDetails = {
  id: ID(1),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const technik = { id: ID(3), name: "Technik", color: "blau" };
const kunde = { id: ID(4), name: "Kunde", color: "rot" };
const columns = [
  { id: ID(5), name: "Offen", position: 0, done: false },
  { id: ID(6), name: "In Arbeit", position: 1, done: false },
  { id: ID(7), name: "Erledigt", position: 2, done: true },
];
const NONE: ProjectFormInfo = {
  enabled: false,
  token: null,
  title: "",
  intro: "",
  askDescription: true,
  askDue: false,
  assigneeId: null,
  columnId: null,
  labelIds: [],
};
const SET_UP: ProjectFormInfo = {
  enabled: true,
  token: TOKEN,
  title: "IT-Anfrage",
  intro: "Was brauchst du?",
  askDescription: true,
  askDue: true,
  assigneeId: lena.id,
  columnId: ID(6),
  labelIds: [technik.id],
};

function formApi(start: ProjectFormInfo, role: ProjectDetails["role"] = "OWNER") {
  let form = start;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [{ ...project, role }] };
        if (call.path === `/projects/${project.id}`) return { body: { ...project, role } };
        if (call.path === `/projects/${project.id}/form`) return { body: form };
        if (call.path === `/projects/${project.id}/people`) return { body: [anna, lena] };
        if (call.path === `/projects/${project.id}/board`) return { body: { columns, tasks: [] } };
        if (call.path === "/labels") return { body: [technik, kunde] };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "PUT" && call.path === `/projects/${project.id}/form`) {
        form = { ...(call.body as SaveFormRequest), token: form.token ?? TOKEN };
        return { body: form };
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/form/new-address`) {
        form = { ...form, token: "ZyXwVuTsRqPoNmLkJiHgFeDcBa543210" };
        return { body: form };
      }
      return undefined;
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Formular" }));

describe("the form in the settings of a project (E5)", () => {
  it("starts without a form and sets one up, switched on, with an address", async () => {
    const user = userEvent.setup();
    const { calls } = formApi(NONE);
    renderApp(`/projects/${project.id}/settings`);
    const form = await section();
    expect(await form.findByRole("heading", { name: "Noch kein Formular" })).toBeVisible();
    await user.click(form.getByRole("button", { name: "Formular einrichten" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Formular einrichten" }));
    const title = dialog.getByRole("textbox", { name: "Titel" });
    expect(title).toHaveValue("Anfrage");
    await user.clear(title);
    // Without a title it says so.
    await user.click(dialog.getByRole("button", { name: "Einrichten" }));
    expect(dialog.getByText("Bitte gib einen Titel ein.")).toBeVisible();
    await user.type(title, "IT-Anfrage");
    await user.type(dialog.getByRole("textbox", { name: "Einleitung" }), "Was brauchst du?");
    await user.click(dialog.getByRole("checkbox", { name: "Fälligkeit" }));
    // Only open columns; the done column is no place for a request.
    await user.click(dialog.getByRole("combobox", { name: "Spalte" }));
    expect(screen.queryByRole("option", { name: "Erledigt" })).toBeNull();
    await user.keyboard("{Escape}");
    await choose(user, dialog.getByRole("combobox", { name: "Spalte" }), "In Arbeit");
    await choose(user, dialog.getByRole("combobox", { name: "Zuständig" }), "Lena Berg");
    await user.click(dialog.getByRole("checkbox", { name: "Technik" }));
    await user.click(dialog.getByRole("button", { name: "Einrichten" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
      {
        enabled: true,
        title: "IT-Anfrage",
        intro: "Was brauchst du?",
        askDescription: true,
        askDue: true,
        assigneeId: lena.id,
        columnId: ID(6),
        labelIds: [technik.id],
      },
    ]);
    expect(await form.findByRole("switch", { name: "Formular an" })).toBeChecked();
    expect(
      form.getByRole("link", { name: `${window.location.origin}/forms/${TOKEN}` }),
    ).toBeVisible();
    expect(form.getByRole("button", { name: "Kopieren: Adresse" })).toBeVisible();
    const summary = form.getByText("IT-Anfrage").closest("div")!;
    expect(summary).toHaveTextContent("Titel · Beschreibung · Fälligkeit");
    expect(summary).toHaveTextContent("In Arbeit");
    expect(summary).toHaveTextContent("Technik");
    expect(summary).toHaveTextContent("Lena Berg");
  });

  it("switches the form off, gives it a new address after asking, and edits it", async () => {
    const user = userEvent.setup();
    const { calls } = formApi(SET_UP);
    renderApp(`/projects/${project.id}/settings`);
    const form = await section();
    await user.click(await form.findByRole("switch", { name: "Formular an" }));
    await waitFor(() => {
      expect(form.getByRole("switch", { name: "Formular an" })).not.toBeChecked();
    });
    expect(calls.filter((call) => call.method === "PUT").at(-1)?.body).toMatchObject({
      enabled: false,
      title: "IT-Anfrage",
      labelIds: [technik.id],
    });

    await user.click(form.getByRole("button", { name: "Neue Adresse" }));
    const confirm = within(await screen.findByRole("alertdialog", { name: "Neue Adresse?" }));
    expect(confirm.getByText(/Die alte Adresse geht danach nicht mehr/)).toBeVisible();
    await user.click(confirm.getByRole("button", { name: "Neue Adresse" }));
    expect(
      await form.findByRole("link", { name: /\/forms\/ZyXwVuTsRqPoNmLkJiHgFeDcBa543210$/ }),
    ).toBeVisible();

    await user.click(form.getByRole("button", { name: "Bearbeiten" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Formular einrichten" }));
    expect(dialog.getByRole("textbox", { name: "Titel" })).toHaveValue("IT-Anfrage");
    // Nobody named: the owner.
    await choose(user, dialog.getByRole("combobox", { name: "Zuständig" }), "Anna Kern (Besitzer)");
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(calls.filter((call) => call.method === "PUT").at(-1)?.body).toMatchObject({
      enabled: false,
      assigneeId: null,
    });
    expect(form.getByText("Anna Kern (Besitzer)")).toBeVisible();
  });

  it("shows readers how it is set up and its address, without anything to change", async () => {
    formApi(SET_UP, "READ");
    renderApp(`/projects/${project.id}/settings`);
    const form = await section();
    expect(await form.findByText("Das Formular ist an.")).toBeVisible();
    expect(form.getByRole("button", { name: "Kopieren: Adresse" })).toBeVisible();
    expect(form.queryByRole("switch")).toBeNull();
    expect(form.queryByRole("button", { name: "Neue Adresse" })).toBeNull();
    expect(form.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });
});

describe("filling a form in (E5)", () => {
  const VIEW: FormView = {
    title: "IT-Anfrage",
    intro: "Was brauchst du?",
    askDescription: true,
    askDue: false,
  };
  function pageApi(view: FormView | null, answer?: { status: number; body: object }) {
    return mockApi({
      handler: (call: MockCall) => {
        if (call.method === "GET" && call.path === `/forms/${TOKEN}`) {
          return view
            ? { body: view }
            : { status: 404, body: { code: "NOT_FOUND", message: "Form not found" } };
        }
        if (call.method === "POST" && call.path === `/forms/${TOKEN}`) {
          const body = call.body as { title: string };
          return (
            answer ?? {
              status: 201,
              body: {
                title: body.title,
                createdAt: "2026-12-18T13:30:00.000Z",
              } satisfies FormRequestDone,
            }
          );
        }
        return undefined;
      },
    });
  }

  it("sends a request, confirms it and offers another one", async () => {
    const user = userEvent.setup();
    const { calls } = pageApi(VIEW);
    renderApp(`/forms/${TOKEN}`);
    expect(await screen.findByRole("heading", { level: 1, name: "IT-Anfrage" })).toBeVisible();
    expect(screen.getByText("Was brauchst du?")).toBeVisible();
    // Not asked for: no due date.
    expect(screen.queryByText("Bis wann?")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Anfrage senden" }));
    expect(screen.getByText("Bitte schreib kurz, worum es geht.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Worum geht es?" })).toHaveFocus();
    await user.type(screen.getByRole("textbox", { name: "Worum geht es?" }), "Neuer Laptop");
    await user.type(screen.getByRole("textbox", { name: "Beschreibung" }), "Der alte ist langsam.");
    await user.click(screen.getByRole("button", { name: "Anfrage senden" }));
    const sent = await screen.findByRole("heading", { name: "Anfrage gesendet" });
    expect(sent).toBeVisible();
    expect(screen.getByText(/„Neuer Laptop“ ist angekommen/)).toBeVisible();
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      { title: "Neuer Laptop", description: "Der alte ist langsam." },
    ]);
    await user.click(screen.getByRole("button", { name: "Noch eine Anfrage" }));
    const title = await screen.findByRole("textbox", { name: "Worum geht es?" });
    expect(title).toHaveValue("");
    await waitFor(() => {
      expect(title).toHaveFocus();
    });
  });

  it("says when too many requests were sent", async () => {
    const user = userEvent.setup();
    pageApi(VIEW, {
      status: 429,
      body: { code: "TOO_MANY_REQUESTS", message: "Too many requests; try again later" },
    });
    renderApp(`/forms/${TOKEN}`);
    await user.type(await screen.findByRole("textbox", { name: "Worum geht es?" }), "Noch eine");
    await user.click(screen.getByRole("button", { name: "Anfrage senden" }));
    expect(
      await screen.findByText("Zu viele Anfragen in kurzer Zeit. Bitte später noch einmal senden."),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Worum geht es?" })).toHaveValue("Noch eine");
  });

  it("names nothing when the form is hidden", async () => {
    pageApi(null);
    renderApp(`/forms/${TOKEN}`);
    expect(
      await screen.findByRole("heading", {
        name: "Dieses Formular gibt es nicht, oder es ist ausgeschaltet.",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Anfrage senden" })).toBeNull();
  });
});
