import type { ApiTokenInfo, CreatedApiToken } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Einstellungen → Sicherheit, "Zugriffstokens" (F5): what a token may do and when it ends is
// tested at the server (apps/api/test/api-tokens.http.spec.ts); here the section itself.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const SECRET = `hakerl_pat_${"A".repeat(39)}wxyz`;

const token = (n: number, extra: Partial<ApiTokenInfo> = {}): ApiTokenInfo => ({
  id: ID(n),
  name: `Skript ${String(n)}`,
  hint: "wxyz",
  readOnly: false,
  createdAt: "2026-11-01T08:00:00.000Z",
  lastUsedAt: null,
  expiresAt: "2027-01-30T08:00:00.000Z",
  ...extra,
});

function tokensApi(
  list: ApiTokenInfo[],
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
  twoFactor = false,
) {
  let current = list;
  return mockApi({
    handler: (call) => {
      const answer = extra(call);
      if (answer) return answer;
      if (call.method === "GET" && call.path === "/auth/tokens") return { body: current };
      if (call.method === "GET" && call.path === "/auth/two-factor") {
        return {
          body: { enabled: twoFactor, required: false, available: true, recoveryCodesLeft: 8 },
        };
      }
      if (call.method === "POST" && call.path === "/auth/tokens") {
        const body = call.body as { name: string; readOnly: boolean };
        const made: CreatedApiToken = {
          token: SECRET,
          info: token(9, { name: body.name, readOnly: body.readOnly }),
        };
        current = [made.info, ...current];
        return { status: 201, body: made };
      }
      if (call.method === "DELETE" && call.path.startsWith("/auth/tokens/")) {
        current = current.filter((entry) => !call.path.endsWith(entry.id));
        return { status: 204 };
      }
      return undefined;
    },
  });
}

const section = async () => within(await screen.findByRole("region", { name: "Zugriffstokens" }));

describe("Einstellungen → Sicherheit → Zugriffstokens (F5)", () => {
  it("lists the tokens with access, last four characters, last use and expiry", async () => {
    tokensApi([
      token(1, { name: "Auswertung", readOnly: true, lastUsedAt: "2026-11-30T09:15:00.000Z" }),
      token(2, { name: "Import", hint: "Q9_x" }),
    ]);
    renderApp("/settings/security");
    const list = within(await screen.findByRole("list", { name: "Zugriffstokens" }));
    const rows = list.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Auswertung");
    expect(rows[0]).toHaveTextContent("Nur lesen");
    expect(rows[0]).toHaveTextContent("Endet auf wxyz · Zuletzt benutzt:");
    expect(rows[0]).toHaveTextContent("Läuft ab am");
    expect(rows[1]).toHaveTextContent("Endet auf Q9_x · Noch nie benutzt · Läuft ab am");
    expect(rows[1]).not.toHaveTextContent("Nur lesen");
  });

  it("says so when there is none", async () => {
    tokensApi([]);
    renderApp("/settings/security");
    const tokens = await section();
    expect(await tokens.findByText("Noch keine Tokens.")).toBeVisible();
    expect(tokens.getByRole("button", { name: "Token anlegen" })).toBeVisible();
  });

  it("makes a token with name, access and lifetime, and shows it once to copy", async () => {
    const user = userEvent.setup();
    const { calls } = tokensApi([]);
    renderApp("/settings/security");
    const tokens = await section();
    await user.click(await tokens.findByRole("button", { name: "Token anlegen" }));
    const form = within(tokens.getByRole("form", { name: "Token anlegen" }));
    const create = form.getByRole("button", { name: "Anlegen" });
    expect(create).toBeDisabled();
    expect(form.getByRole("textbox", { name: "Name" })).toHaveFocus();
    // No second factor: no field for a code.
    expect(form.queryByRole("textbox", { name: "Code" })).not.toBeInTheDocument();

    await user.type(form.getByRole("textbox", { name: "Name" }), "  Auswertung ");
    await user.click(form.getByRole("radio", { name: /Nur lesen/ }));
    await choose(user, form.getByRole("combobox", { name: "Gültig für" }), "30 Tage");
    await user.type(form.getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.click(create);

    const shown = within(await screen.findByRole("region", { name: "Dein Token „Auswertung“" }));
    expect(shown.getByRole("heading", { name: "Dein Token „Auswertung“" })).toHaveFocus();
    expect(shown.getByText(SECRET)).toBeVisible();
    expect(shown.getByRole("button", { name: "Kopieren: Token" })).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      name: "Auswertung",
      readOnly: true,
      days: 30,
      password: "ein-langes-passwort",
    });

    await user.click(shown.getByRole("button", { name: "Fertig" }));
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
    expect(tokens.getByRole("button", { name: "Token anlegen" })).toHaveFocus();
    const list = within(tokens.getByRole("list", { name: "Zugriffstokens" }));
    expect(list.getByRole("listitem")).toHaveTextContent("Auswertung");
  });

  it("asks for the code of the second factor where there is one", async () => {
    const user = userEvent.setup();
    const { calls } = tokensApi([], undefined, true);
    renderApp("/settings/security");
    const tokens = await section();
    await user.click(await tokens.findByRole("button", { name: "Token anlegen" }));
    const form = within(tokens.getByRole("form", { name: "Token anlegen" }));
    await user.type(form.getByRole("textbox", { name: "Name" }), "Skript");
    await user.type(form.getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    const create = form.getByRole("button", { name: "Anlegen" });
    expect(create).toBeDisabled();
    await user.type(await form.findByRole("textbox", { name: "Code" }), "123456");
    await user.click(create);
    await screen.findByRole("region", { name: "Dein Token „Skript“" });
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      name: "Skript",
      readOnly: false,
      days: 90,
      password: "ein-langes-passwort",
      code: "123456",
    });
  });

  it("shows why a token was not made, and keeps what was typed", async () => {
    const user = userEvent.setup();
    tokensApi([], (call) =>
      call.method === "POST" && call.path === "/auth/tokens"
        ? { status: 400, body: { code: "WRONG_PASSWORD", message: "wrong" } }
        : undefined,
    );
    renderApp("/settings/security");
    const tokens = await section();
    await user.click(await tokens.findByRole("button", { name: "Token anlegen" }));
    const form = within(tokens.getByRole("form", { name: "Token anlegen" }));
    await user.type(form.getByRole("textbox", { name: "Name" }), "Skript");
    await user.type(form.getByLabelText("Aktuelles Passwort"), "falsch-falsch");
    await user.click(form.getByRole("button", { name: "Anlegen" }));
    expect(await form.findByRole("alert")).toHaveTextContent(/Passwort/);
    expect(form.getByRole("textbox", { name: "Name" })).toHaveValue("Skript");

    await user.click(form.getByRole("button", { name: "Abbrechen" }));
    expect(tokens.queryByRole("form")).not.toBeInTheDocument();
    expect(tokens.getByRole("button", { name: "Token anlegen" })).toHaveFocus();
  });

  it("revokes a token in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = tokensApi([token(1, { name: "Auswertung" }), token(2, { name: "Import" })]);
    renderApp("/settings/security");
    const list = within(await screen.findByRole("list", { name: "Zugriffstokens" }));
    await user.click(list.getByRole("button", { name: "Widerrufen: Auswertung" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(list.getByRole("button", { name: "Wirklich widerrufen" }));
    await waitFor(() => {
      expect(list.getAllByRole("listitem")).toHaveLength(1);
    });
    expect(calls.find((call) => call.method === "DELETE")?.path).toBe(`/auth/tokens/${ID(1)}`);
    expect(list.getByRole("listitem")).toHaveTextContent("Import");
  });

  it("keeps the focus on the section when the tenth token was made", async () => {
    const user = userEvent.setup();
    tokensApi(Array.from({ length: 9 }, (_, n) => token(n + 1)));
    renderApp("/settings/security");
    const tokens = await section();
    await user.click(await tokens.findByRole("button", { name: "Token anlegen" }));
    const form = within(tokens.getByRole("form", { name: "Token anlegen" }));
    await user.type(form.getByRole("textbox", { name: "Name" }), "Zehn");
    await user.type(form.getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.click(form.getByRole("button", { name: "Anlegen" }));
    const shown = within(await screen.findByRole("region", { name: "Dein Token „Zehn“" }));
    await user.click(shown.getByRole("button", { name: "Fertig" }));
    // "Token anlegen" is gone; the sentence in its place takes the focus.
    expect(
      await tokens.findByText(
        "Du hast schon 10 Tokens. Widerrufe zuerst eines, um ein neues anzulegen.",
      ),
    ).toHaveFocus();
  });

  it("offers no new token beyond ten", async () => {
    tokensApi(Array.from({ length: 10 }, (_, n) => token(n + 1)));
    renderApp("/settings/security");
    const tokens = await section();
    expect(
      await tokens.findByText(
        "Du hast schon 10 Tokens. Widerrufe zuerst eines, um ein neues anzulegen.",
      ),
    ).toBeVisible();
    expect(tokens.queryByRole("button", { name: "Token anlegen" })).not.toBeInTheDocument();
  });
});
