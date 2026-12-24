import type { AiStatus, AiTaskDrafts } from "@hakerl/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// K12, K13: "Aufgaben aus Text oder Bild". The rules at the server are tested in
// apps/api/test/ai-tasks-from.http.spec.ts.

const DRAFTS: AiTaskDrafts = {
  aufgaben: [
    {
      titel: "Angebot schicken",
      beschreibung: "Laut Telefonat.",
      kunde: { id: "018f0000-0000-7000-8000-0000000000c1", name: "Zeller GmbH" },
      faellig: "2026-12-04",
      prioritaet: "HIGH",
    },
    { titel: "Drucker prüfen", beschreibung: "", kunde: null, faellig: null, prioritaet: "NONE" },
  ],
};
const streamed = (result: object) =>
  [
    { type: "delta", text: JSON.stringify(result).slice(0, 20) },
    { type: "result", result, remainingToday: 29 },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");

function captureApi(
  status: Partial<AiStatus> = {},
  extra: (call: MockCall) => { body?: unknown } | undefined = () => undefined,
) {
  const ai: AiStatus = {
    available: true,
    blockedBy: null,
    remainingToday: 30,
    images: false,
    voice: false,
    webSearch: false,
    ...status,
  };
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "GET" && call.path.startsWith("/ai/status")) return { body: ai };
      if (call.method === "GET" && call.path === "/customers?status=ACTIVE") {
        return { body: [{ id: DRAFTS.aufgaben[0]?.kunde?.id, name: "Zeller GmbH", code: "zel" }] };
      }
      if (call.method === "POST" && call.path.startsWith("/ai/tasks-from-")) {
        return { text: streamed(DRAFTS) };
      }
      if (call.method === "POST" && call.path === "/ai/tasks-from/apply") {
        const { tasks } = call.body as { tasks: unknown[] };
        return { status: 201, body: { projectId: TEST_INBOX.id, count: tasks.length } };
      }
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;
const openFromInbox = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Aus Text oder Bild" }));
  return screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
};
const png = () =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])], "tafel.png", {
    type: "image/png",
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Aufgaben aus Text oder Bild (K12, K13)", () => {
  it("is not offered while the AI is off", async () => {
    captureApi({ available: false, blockedBy: "OFF" });
    renderApp("/inbox");
    await screen.findByRole("heading", { level: 1, name: "Meine Aufgaben" });
    expect(screen.queryByRole("button", { name: "Aus Text oder Bild" })).toBeNull();
  });

  it("sends the text only with „Aufgaben erkennen“, then creates the chosen tasks as edited", async () => {
    const user = userEvent.setup();
    const { calls } = captureApi();
    renderApp("/inbox");
    const dialog = await openFromInbox(user);
    const field = within(dialog).getByRole("textbox", { name: "Text" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.type(field, "Bitte schick das Angebot an Zeller.");
    expect(calls.some((call) => call.path.startsWith("/ai/tasks-from"))).toBe(false);
    const find = within(dialog).getByRole("button", { name: "Aufgaben erkennen" });
    expect(find).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
    await user.click(find);
    expect(calls).toContainEqual({
      method: "POST",
      path: "/ai/tasks-from-text",
      body: { text: "Bitte schick das Angebot an Zeller.", projectId: null },
    });

    // The tasks to edit: title, customer, due date and priority as found.
    expect(
      await within(dialog).findByText("2 Aufgaben gefunden. Sie kommen nach „Meine Aufgaben“."),
    ).toBeInTheDocument();
    const title = within(dialog).getByRole("textbox", { name: "Titel von Aufgabe 1" });
    expect(title).toHaveValue("Angebot schicken");
    expect(within(dialog).getByRole("combobox", { name: "Kunde von Aufgabe 1" })).toHaveTextContent(
      "Zeller GmbH",
    );
    await user.clear(title);
    await user.type(title, "Angebot an Zeller schicken");
    await user.click(within(dialog).getByRole("checkbox", { name: "Aufgabe 2 anlegen" }));
    await user.click(within(dialog).getByRole("button", { name: "1 Aufgabe anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/ai/tasks-from/apply",
      body: {
        projectId: null,
        tasks: [
          {
            title: "Angebot an Zeller schicken",
            description: "Laut Telefonat.",
            customerId: DRAFTS.aufgaben[0]?.kunde?.id,
            due: "2026-12-04",
            priority: "HIGH",
          },
        ],
      },
    });
    expect(
      await within(dialog).findByText("1 Aufgabe in „Meine Aufgaben“ angelegt."),
    ).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "Dorthin" })).toHaveAttribute("href", "/inbox");
  });

  it("takes no picture while the admin has not allowed it, and says why", async () => {
    captureApi();
    renderApp("/inbox");
    const dialog = await openFromInbox(userEvent.setup());
    expect(within(dialog).queryByRole("button", { name: "Bild wählen" })).toBeNull();
    fireEvent.paste(within(dialog).getByRole("textbox", { name: "Text" }), {
      clipboardData: { files: [png()], types: ["Files"] },
    });
    expect(
      await within(dialog).findByText(
        "Bilder an die KI sind ausgeschaltet. Ein Admin erlaubt sie in den KI-Einstellungen.",
      ),
    ).toBeInTheDocument();
  });

  it("sends a chosen picture, with the right notice, and only on „Aufgaben erkennen“", async () => {
    const user = userEvent.setup();
    const { calls } = captureApi({ images: true });
    renderApp("/inbox");
    const dialog = await openFromInbox(user);
    await user.upload(within(dialog).getByLabelText("Bild wählen", { selector: "input" }), png());
    expect(await within(dialog).findByText("tafel.png")).toBeInTheDocument();
    const find = within(dialog).getByRole("button", { name: "Aufgaben erkennen" });
    expect(find).toHaveAccessibleDescription("Sendet das Bild an Anthropic.");
    expect(calls.some((call) => call.path.startsWith("/ai/tasks-from"))).toBe(false);
    await user.click(find);
    expect(
      calls.some((call) => call.method === "POST" && call.path === "/ai/tasks-from-image"),
    ).toBe(true);
    expect(await within(dialog).findByText(/2 Aufgaben gefunden/)).toBeInTheDocument();
  });

  it("opens with a picture pasted in the inbox while no field has the focus", async () => {
    captureApi({ images: true });
    renderApp("/inbox");
    await screen.findByRole("button", { name: "Aus Text oder Bild" });
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { files: [png()] } });
    act(() => {
      document.dispatchEvent(event);
    });
    const dialog = await screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
    expect(await within(dialog).findByText("tafel.png")).toBeInTheDocument();
  });

  it("offers the microphone only with the admin's switch, and puts what was said into the field", async () => {
    const started = vi.fn();
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        made.push(this);
      }
      start = () => {
        started();
      };
      stop = () => {
        this.onend?.();
      };
    }
    const made: FakeRecognition[] = [];
    vi.stubGlobal("SpeechRecognition", FakeRecognition);

    const user = userEvent.setup();
    captureApi();
    const first = renderApp("/inbox");
    const without = await openFromInbox(user);
    expect(within(without).queryByRole("button", { name: "Diktieren" })).toBeNull();
    first.unmount();

    const { calls } = captureApi({ voice: true });
    renderApp("/inbox");
    const dialog = await openFromInbox(user);
    await user.click(within(dialog).getByRole("button", { name: "Diktieren" }));
    expect(started).toHaveBeenCalled();
    act(() => {
      made.at(-1)?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "Drucker im zweiten Stock prüfen" }], { isFinal: true }),
        ],
      });
    });
    expect(within(dialog).getByRole("textbox", { name: "Text" })).toHaveValue(
      "Drucker im zweiten Stock prüfen",
    );
    // Said, not sent: only "Aufgaben erkennen" sends.
    expect(calls.some((call) => call.path.startsWith("/ai/tasks-from"))).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Diktat beenden" }));
    expect(within(dialog).getByRole("button", { name: "Diktieren" })).toBeInTheDocument();
  });

  it("is reached from „Neue Aufgabe“ with „Mehrere mit KI“, and from the command search", async () => {
    const user = userEvent.setup();
    captureApi();
    renderApp("/inbox");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const quick = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    await user.click(await within(quick).findByRole("button", { name: "Mehrere mit KI" }));
    const dialog = await screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
    expect(screen.queryByRole("dialog", { name: "Neue Aufgabe" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Aufgaben aus Text oder Bild" })).toBeNull();
    });

    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog");
    await user.type(within(palette).getByRole("combobox"), "Aufgaben aus");
    await user.click(
      await within(palette).findByRole("option", { name: /Aufgaben aus Text oder Bild/ }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Aufgaben aus Text oder Bild" }),
    ).toBeInTheDocument();
  });
});
