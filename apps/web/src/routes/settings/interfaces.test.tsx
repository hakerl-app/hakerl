import type { CreatedWebhook, SystemInfo, WebhookDeliveryInfo, WebhookInfo } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Webhooks (F5) in the interface: the switch of the admin under System, and the page
// "Schnittstellen" for everybody while webhooks are allowed. What goes out and to whom:
// apps/api/test/webhooks.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const SECRET = `whsec_${"s".repeat(43)}`;
const SYSTEM: SystemInfo = {
  version: "1.6.0",
  publicUrl: null,
  mail: null,
  push: { enabled: false, publicKey: null, subject: null, devices: 0 },
  secretConfigured: true,
};

const hook = (n: number, extra: Partial<WebhookInfo> = {}): WebhookInfo => ({
  id: ID(n),
  host: "n8n.example.com",
  hint: "abcd",
  projectId: null,
  events: ["task.created", "task.done"],
  active: true,
  failures: 0,
  disabledAt: null,
  lastSuccessAt: null,
  lastError: null,
  createdAt: "2026-11-30T09:00:00.000Z",
  ...extra,
});

function webhooksApi(
  start: WebhookInfo[],
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  let list = start;
  const deliveries: WebhookDeliveryInfo[] = [];
  return mockApi({
    handler: (call) => {
      const answer = extra(call);
      if (answer) return answer;
      if (call.path === "/webhooks/status") return { body: { enabled: true } };
      if (call.method === "GET" && call.path === "/webhooks") return { body: list };
      if (call.method === "POST" && call.path === "/webhooks") {
        const body = call.body as { events: WebhookInfo["events"]; projectId: string | null };
        const made: CreatedWebhook = {
          secret: SECRET,
          webhook: hook(9, { events: body.events, projectId: body.projectId }),
        };
        list = [made.webhook, ...list];
        return { status: 201, body: made };
      }
      const match = /^\/webhooks\/([^/]+)(\/.*)?$/.exec(call.path);
      if (!match) return undefined;
      const [, id, rest] = match;
      if (call.method === "PATCH" && rest === undefined) {
        const { active } = call.body as { active: boolean };
        list = list.map((entry) => (entry.id === id ? { ...entry, active } : entry));
        return { body: list.find((entry) => entry.id === id) };
      }
      if (call.method === "DELETE" && rest === undefined) {
        list = list.filter((entry) => entry.id !== id);
        return { status: 204 };
      }
      if (call.method === "POST" && rest === "/test") {
        const ping: WebhookDeliveryInfo = {
          id: ID(50 + deliveries.length),
          event: "ping",
          state: "SENT",
          attempts: 1,
          createdAt: "2026-11-30T10:00:00.000Z",
          sentAt: "2026-11-30T10:00:01.000Z",
          lastError: null,
        };
        deliveries.unshift(ping);
        return { status: 202, body: ping };
      }
      if (call.method === "GET" && rest === "/deliveries") return { body: deliveries };
      return undefined;
    },
  });
}

describe("Einstellungen → Schnittstellen (F5)", () => {
  it("is in the menu only while the admin allows webhooks", async () => {
    mockApi();
    renderApp("/settings/appearance");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    await within(sections).findByRole("link", { name: "Darstellung" });
    expect(within(sections).queryByRole("link", { name: "Schnittstellen" })).toBeNull();
  });

  it("says so when webhooks are not allowed", async () => {
    mockApi();
    renderApp("/settings/interfaces");
    expect(
      await screen.findByText(/Webhooks sind hier nicht erlaubt/, { selector: "h2" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Webhook anlegen" })).toBeNull();
  });

  it("makes a webhook with address, project and events, and shows its secret once", async () => {
    const user = userEvent.setup();
    const { calls } = webhooksApi([]);
    renderApp("/settings/interfaces");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(await within(sections).findByRole("link", { name: "Schnittstellen" })).toBeVisible();
    expect(await screen.findByText("Noch keine Webhooks.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Webhook anlegen" }));
    const form = within(screen.getByRole("form", { name: "Webhook anlegen" }));
    expect(form.getByRole("textbox", { name: "Adresse" })).toHaveFocus();
    const create = form.getByRole("button", { name: "Anlegen" });
    expect(create).toBeDisabled();
    await user.type(form.getByRole("textbox", { name: "Adresse" }), "https://n8n.example.com/x");
    // Two events are chosen at first; one more, one less.
    expect(form.getByRole("checkbox", { name: "Aufgabe angelegt" })).toBeChecked();
    await user.click(form.getByRole("checkbox", { name: "Neuer Kommentar" }));
    await user.click(form.getByRole("checkbox", { name: "Aufgabe erledigt" }));
    await choose(
      user,
      form.getByRole("combobox", { name: "Projekt" }),
      "Alle Projekte, die ich sehe",
    );
    await user.type(form.getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.click(create);

    const shown = within(await screen.findByRole("region", { name: /^Geheimnis für/ }));
    expect(shown.getByRole("heading")).toHaveFocus();
    expect(shown.getByText(SECRET)).toBeVisible();
    expect(shown.getByRole("button", { name: "Kopieren: Geheimnis" })).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      url: "https://n8n.example.com/x",
      projectId: null,
      events: ["task.created", "comment.created"],
      password: "ein-langes-passwort",
    });
    await user.click(shown.getByRole("button", { name: "Fertig" }));
    expect(screen.queryByText(SECRET)).toBeNull();
    expect(await screen.findByRole("button", { name: "Webhook anlegen" })).toHaveFocus();
    const list = within(screen.getByRole("list", { name: "Webhooks" }));
    expect(list.getByRole("listitem")).toHaveTextContent(
      "n8n.example.com …abcdAktivAlle Projekte, die ich sehe · 2 Ereignisse · Noch nichts gesendet",
    );
  });

  it("names why an address is refused", async () => {
    const user = userEvent.setup();
    webhooksApi([], (call) =>
      call.method === "POST" && call.path === "/webhooks"
        ? {
            status: 400,
            body: {
              statusCode: 400,
              code: "WEBHOOK_ADDRESS_REFUSED",
              reason: "address in the own network",
            },
          }
        : undefined,
    );
    renderApp("/settings/interfaces");
    await user.click(await screen.findByRole("button", { name: "Webhook anlegen" }));
    const form = within(screen.getByRole("form", { name: "Webhook anlegen" }));
    await user.type(form.getByRole("textbox", { name: "Adresse" }), "https://10.0.0.5/x");
    await user.type(form.getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.click(form.getByRole("button", { name: "Anlegen" }));
    expect(await form.findByRole("alert")).toHaveTextContent(
      "Diese Adresse liegt im eigenen Netz.",
    );
  });

  it("sends a test, shows the deliveries, switches off and deletes in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = webhooksApi([
      hook(1, { lastError: "webhook 503", failures: 2 }),
      hook(2, { host: "hooks.example.org", disabledAt: "2026-11-30T08:00:00.000Z", failures: 20 }),
    ]);
    renderApp("/settings/interfaces");
    const list = within(await screen.findByRole("list", { name: "Webhooks" }));
    const [first, second] = list.getAllByRole("listitem");
    expect(first).toHaveTextContent("Letzter Fehler: webhook 503 (2 Fehler in Folge)");
    expect(second).toHaveTextContent("Abgeschaltet");
    expect(second).toHaveTextContent(/Nach 20 Fehlern in Folge/);
    const off = within(second!).getByRole("button", { name: /^Test senden/ });
    expect(off).toBeDisabled();

    const row = within(first!);
    await user.click(row.getByRole("button", { name: "Test senden: n8n.example.com …abcd" }));
    const deliveries = within(
      await row.findByRole("list", { name: "Zustellungen von n8n.example.com …abcd" }),
    );
    expect(deliveries.getByRole("listitem")).toHaveTextContent("Test · gesendet");
    expect(
      row.getByRole("button", { name: "Zustellungen: n8n.example.com …abcd" }),
    ).toHaveAttribute("aria-expanded", "true");

    await user.click(row.getByRole("button", { name: "Ausschalten: n8n.example.com …abcd" }));
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ active: false });
    });
    expect(await row.findByText("Aus")).toBeVisible();

    await user.click(row.getByRole("button", { name: "Löschen: n8n.example.com …abcd" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(row.getByRole("button", { name: "Wirklich löschen" }));
    await waitFor(() => {
      expect(list.getAllByRole("listitem")).toHaveLength(1);
    });
  });
});

describe("Einstellungen → System → Webhooks (F5)", () => {
  function systemApi() {
    let settings = { enabled: false, internalHosts: [] as string[] };
    return mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/system" && call.method === "GET") return { body: SYSTEM };
        if (call.path !== "/system/webhooks") return undefined;
        if (call.method === "PUT") {
          settings = call.body as typeof settings;
          return { body: settings };
        }
        return { body: settings };
      },
    });
  }

  it("switches webhooks on at once and saves the hosts when the field is left", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi();
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Webhooks" }));
    await user.click(await section.findByRole("switch", { name: "Webhooks erlauben" }));
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        enabled: true,
        internalHosts: [],
      });
    });
    const hosts = section.getByRole("textbox", { name: "Hosts im eigenen Netz" });
    await user.type(hosts, "N8N.intern{Enter}n8n.intern{Enter}10.0.0.5");
    fireEvent.blur(hosts);
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PUT").at(-1)?.body).toEqual({
        enabled: true,
        internalHosts: ["n8n.intern", "10.0.0.5"],
      });
    });
    expect(hosts).toHaveValue("n8n.intern\n10.0.0.5");
  });

  it("does not save a host that is no name", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi();
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Webhooks" }));
    const hosts = await section.findByRole("textbox", { name: "Hosts im eigenen Netz" });
    await user.type(hosts, "http://böse/");
    fireEvent.blur(hosts);
    expect(await section.findByText(/Bitte nur Namen oder IPv4-Adressen/)).toBeVisible();
    expect(hosts).toHaveAttribute("aria-invalid", "true");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });
});
