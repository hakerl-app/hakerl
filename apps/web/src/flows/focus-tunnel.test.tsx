import type { TaskDetails, ViewTask } from "@hakerl/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sounds } from "@/effects/sound-engine";
import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { createNoise, NOISE_VOLUME, type NoiseContextLike } from "@/effects/noise";

// B12: the focus tunnel goes through the open tasks of "Mein Tag" with a timer.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const today = (id: string, title: string): ViewTask => ({
  id,
  projectId: ID(8),
  columnId: ID(9),
  title,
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
  projectName: "Kunden-Onboarding",
  role: "OWNER",
});
const router = today(ID(1), "Router tauschen");
const tasks = [router, today(ID(2), "Angebot schreiben")];
const details = (task: ViewTask): TaskDetails => ({
  ...task,
  description: "",
  doneAt: null,
  subtasks:
    task.id === ID(1)
      ? [{ id: ID(5), title: "Alten Router abbauen", done: false, position: 0, minutes: null }]
      : [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
});

function focusApi() {
  return mockApi({
    handler: (call) => {
      if (call.method === "GET" && call.path === "/my-day") {
        return { body: { day: "2026-11-27", tasks, suggestions: [], schedule: [] } };
      }
      const task = tasks.find((one) => call.path === `/tasks/${one.id}`);
      if (call.method === "GET" && task) return { body: details(task) };
      if (call.method === "PATCH" && task) {
        return { body: { ...details(task), ...(call.body as object) } };
      }
      if (call.method === "PATCH" && call.path === `/subtasks/${ID(5)}`) {
        return { body: details(router) };
      }
      if (call.method === "GET" && call.path === `/projects/${ID(8)}`) {
        return { body: { id: ID(8), name: "Kunden-Onboarding", role: "OWNER", shares: [] } };
      }
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;

async function openTunnel(user: User) {
  await user.click(await screen.findByRole("button", { name: "Fokus" }));
  const tunnel = await screen.findByRole("dialog", { name: "Fokus" });
  await waitFor(() => {
    expect(within(tunnel).getByRole("button", { name: "Starten" })).toHaveFocus();
  });
  return tunnel;
}

const timer = (tunnel: HTMLElement) => within(tunnel).getByRole("timer");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the focus tunnel (B12)", () => {
  it("counts 25 minutes with the clock: after a time in the background it is right", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T10:00:00+01:00"));
    const user = userEvent.setup();
    focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    expect(timer(tunnel)).toHaveTextContent("25:00");
    expect(within(tunnel).getByText("Aufgabe 1 von 2")).toBeInTheDocument();

    // The space bar starts it.
    await user.keyboard(" ");
    expect(within(tunnel).getByRole("button", { name: "Anhalten" })).toBeInTheDocument();
    // Ten minutes in the background, without one tick: back in sight, the time is right.
    vi.setSystemTime(new Date("2026-11-27T10:10:00+01:00"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(timer(tunnel)).toHaveTextContent("15:00");

    // Held, it stands.
    await user.keyboard(" ");
    vi.setSystemTime(new Date("2026-11-27T11:00:00+01:00"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(timer(tunnel)).toHaveTextContent("15:00");
    expect(within(tunnel).getByRole("button", { name: "Starten" })).toBeInTheDocument();
  });

  it("rings the bell at the end and goes on to a break of five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T10:00:00+01:00"));
    const bell = vi.spyOn(sounds, "play");
    const user = userEvent.setup();
    focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    // 15 minutes are chosen.
    await user.click(within(tunnel).getByRole("radio", { name: "15" }));
    expect(timer(tunnel)).toHaveTextContent("15:00");
    await user.click(within(tunnel).getByRole("button", { name: "Starten" }));
    vi.setSystemTime(new Date("2026-11-27T10:15:01+01:00"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => {
      expect(within(tunnel).getByText("Pause")).toBeInTheDocument();
    });
    expect(timer(tunnel)).toHaveTextContent("05:00");
    expect(bell).toHaveBeenCalledWith("bell", undefined);
  });

  it("ticks off with „Erledigt“ and Ctrl+Enter; after the last it ends with an empty state", async () => {
    const user = userEvent.setup();
    const { calls } = focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    // The checklist of the task can be ticked in the tunnel.
    await user.click(await within(tunnel).findByRole("checkbox", { name: /Alten Router abbauen/ }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/subtasks/${ID(5)}`,
      body: { done: true },
    });

    await user.click(within(tunnel).getByRole("button", { name: "Erledigt" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(1)}`,
      body: { done: true },
    });
    expect(await within(tunnel).findByRole("heading", { name: "Angebot schreiben" })).toBeVisible();
    expect(within(tunnel).getByText("Aufgabe 2 von 2")).toBeInTheDocument();
    // Back to the timer: the space bar holds it, Ctrl+Enter and the arrow go on.
    expect(within(tunnel).getByRole("button", { name: "Starten" })).toHaveFocus();

    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(2)}`,
      body: { done: true },
    });
    expect(
      await within(tunnel).findByRole("heading", { name: "2 Aufgaben erledigt" }),
    ).toBeVisible();
    const finish = within(tunnel).getByRole("button", { name: "Fertig" });
    await waitFor(() => {
      expect(finish).toHaveFocus();
    });
    await user.click(finish);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Fokus" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Fokus" })).toHaveFocus();
    });
  });

  it("says so when a tick fails, and does not count it", async () => {
    const user = userEvent.setup();
    mockApi({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/my-day") {
          return { body: { day: "2026-11-27", tasks, suggestions: [], schedule: [] } };
        }
        const task = tasks.find((one) => call.path === `/tasks/${one.id}`);
        if (call.method === "GET" && task) return { body: details(task) };
        if (call.method === "PATCH" && task?.id === ID(1)) {
          return { status: 403, body: { statusCode: 403, code: "FORBIDDEN" } };
        }
        if (call.method === "PATCH" && task) {
          return { body: { ...details(task), ...(call.body as object) } };
        }
        return undefined;
      },
    });
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    await user.click(within(tunnel).getByRole("button", { name: "Erledigt" }));
    expect(
      await screen.findByText(/^„Router tauschen“ ließ sich nicht abhaken/),
    ).toBeInTheDocument();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(
      await within(tunnel).findByRole("heading", { name: "1 Aufgabe erledigt" }),
    ).toBeVisible();
  });

  it("leaves the space bar to the other buttons, and ignores a held key", async () => {
    const user = userEvent.setup();
    const { calls } = focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    // On "Überspringen" the space bar presses it; the timer stays as it was.
    act(() => {
      within(tunnel).getByRole("button", { name: "Überspringen" }).focus();
    });
    await user.keyboard(" ");
    expect(await within(tunnel).findByRole("heading", { name: "Angebot schreiben" })).toBeVisible();
    expect(within(tunnel).getByRole("button", { name: "Starten" })).toBeInTheDocument();
    // Ctrl+Enter held down ticks one task, not every one.
    const toggleButton = within(tunnel).getByRole("button", { name: "Starten" });
    fireEvent.keyDown(toggleButton, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(toggleButton, { key: "Enter", ctrlKey: true, repeat: true });
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
  });

  it("skips with the arrow to the right and leaves the task open", async () => {
    const user = userEvent.setup();
    const { calls } = focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    await user.keyboard("{ArrowRight}");
    expect(await within(tunnel).findByRole("heading", { name: "Angebot schreiben" })).toBeVisible();
    await user.click(within(tunnel).getByRole("button", { name: "Überspringen" }));
    expect(await within(tunnel).findByRole("heading", { name: "Nichts erledigt" })).toBeVisible();
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
  });

  it("keeps the keyboard inside and closes with Escape, back to the button", async () => {
    const user = userEvent.setup();
    focusApi();
    renderApp("/my-day");
    const tunnel = await openTunnel(user);
    // Tab after tab stays in the tunnel.
    for (let step = 0; step < 12; step += 1) {
      await user.tab();
      expect(tunnel.contains(document.activeElement)).toBe(true);
    }
    // The noise has its own switch, off at first.
    const noise = within(tunnel).getByRole("switch", { name: "Rauschen" });
    expect(noise).toHaveAttribute("aria-checked", "false");
    await user.click(noise);
    expect(noise).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Fokus" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Fokus" })).toHaveFocus();
    });
  });

  it("starts from the menu of a task with this one task only", async () => {
    const user = userEvent.setup();
    focusApi();
    renderApp(`/tasks/${ID(1)}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fokus" }));
    const tunnel = await screen.findByRole("dialog", { name: "Fokus" });
    expect(within(tunnel).getByText("Eine Aufgabe")).toBeInTheDocument();
    expect(within(tunnel).getByRole("heading", { name: "Router tauschen" })).toBeVisible();
    fireEvent.keyDown(tunnel, { key: "Escape" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Aufgabe" })).toHaveFocus();
    });
  });
});

describe("the noise of the tunnel (B12)", () => {
  it("is a quiet loop of made noise that ends when it is switched off", () => {
    const started = vi.fn();
    const stopped = vi.fn();
    const gain = { gain: { value: 1 }, connect: vi.fn() };
    const source = {
      buffer: null,
      loop: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: started,
      stop: stopped,
    };
    const context = {
      sampleRate: 8000,
      state: "running",
      destination: {},
      resume: vi.fn(),
      suspend: vi.fn(),
      createBuffer: (_channels: number, length: number) => {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      },
      createBufferSource: () => source,
      createBiquadFilter: () => ({ type: "", frequency: { value: 0 }, connect: vi.fn() }),
      createGain: () => gain,
    };
    const noise = createNoise(() => context as unknown as NoiseContextLike);
    noise.start();
    expect(started).toHaveBeenCalledTimes(1);
    expect(source.loop).toBe(true);
    expect(gain.gain.value).toBe(NOISE_VOLUME);
    noise.hold(true);
    expect(context.suspend).toHaveBeenCalled();
    noise.stop();
    expect(stopped).toHaveBeenCalledTimes(1);
  });
});
