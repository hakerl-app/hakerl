import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { QueueService } from "../src/queue/queue.service.js";
import { TRASH_PURGE_JOB } from "../src/trash/trash.cleanup.js";
import { createTestApp, type TestApp } from "./app.js";

// The background queue (pg-boss in PostgreSQL) with the real jobs of the application.

let t: TestApp;
let queue: QueueService;
let runs = 0;

async function until(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error("Timed out waiting for the queue");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  t = await createTestApp();
  queue = t.app.get(QueueService);
  queue.every({
    name: "test-counter",
    cron: "0 3 1 1 *",
    expireInSeconds: 60,
    run: () => {
      runs += 1;
      return Promise.resolve();
    },
  });
  await queue.start({ pollingIntervalSeconds: 0.5 });
}, 60_000);

afterAll(async () => {
  await t.close();
});

describe("background queue", () => {
  it("does not run for tests and command-line tools unless it is started", async () => {
    const other = await createTestApp();
    expect(await other.app.get(QueueService).trigger(TRASH_PURGE_JOB)).toBe(false);
    await other.close();
  });

  it("stores the schedule of every registered job", async () => {
    expect(queue.jobNames).toContain(TRASH_PURGE_JOB);
    expect(await queue.schedules()).toEqual(
      expect.arrayContaining([`${TRASH_PURGE_JOB} 17 * * * *`, "test-counter 0 3 1 1 *"]),
    );
  });

  it("runs a job when asked, and again after the first run is through", async () => {
    expect(await queue.trigger("test-counter")).toBe(true);
    await until(() => runs === 1);
    // The job has returned; the queue notes the end of the run a moment later. Until then a
    // new run is refused (nothing is added while one is active), so the test asks until the
    // first run is through.
    await until(() => queue.trigger("test-counter"));
    await until(() => runs === 2);
    expect(await queue.trigger("unknown-job")).toBe(false);
  });

  it("refuses to register a job twice or after the start", () => {
    const job = { cron: "* * * * *", expireInSeconds: 60, run: () => Promise.resolve() };
    expect(() => {
      queue.every({ name: "test-counter", ...job });
    }).toThrow(/registered twice/);
    expect(() => {
      queue.every({ name: "too-late", ...job });
    }).toThrow(/before the queue starts/);
  });

  it("can be started again after a stop: schedules and jobs survive a restart", async () => {
    await queue.stop();
    expect(await queue.trigger("test-counter")).toBe(false);
    await queue.start({ pollingIntervalSeconds: 0.5 });
    expect(await queue.schedules()).toEqual(
      expect.arrayContaining([`${TRASH_PURGE_JOB} 17 * * * *`]),
    );
    const before = runs;
    expect(await queue.trigger("test-counter")).toBe(true);
    await until(() => runs === before + 1);
  }, 60_000);
});
