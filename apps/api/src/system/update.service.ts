import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  type StartUpdateRequest,
  UPDATE_ERRORS,
  UPDATE_STATES,
  UPDATE_STEPS,
  type UpdateInfo,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { verifyPassword } from "../auth/password.js";
import { TwoFactorService } from "../auth/two-factor.service.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import type { User } from "../generated/prisma/client.js";
import { readStatusFile } from "./status-file.js";
import { APP_VERSION } from "./version.js";

/** The service takes a request within seconds; after this time it does not run. */
const ANSWER_MS = 2 * 60 * 1000;
/** No step of an update takes this long: the server was switched off in the middle of it. */
const SILENT_MS = 90 * 60 * 1000;
/** The notes of many versions at once are cut off here. */
const CHANGELOG_CHARS = 100_000;

const version = z.string().regex(/^\d+\.\d+\.\d+$/);
/** An empty or unreadable value counts as not there. */
const orNull = <T extends z.ZodType>(schema: T) => schema.nullable().catch(null);

/** The status as scripts/updater.sh writes it: one "key=value" per line. */
const statusSchema = z.object({
  format: z.literal("1"),
  state: z.enum(UPDATE_STATES),
  step: orNull(z.enum(UPDATE_STEPS)),
  error: orNull(z.enum(UPDATE_ERRORS)),
  updatedAt: z.iso.datetime(),
  checkedAt: orNull(z.iso.datetime()),
  finishedAt: orNull(z.iso.datetime()),
  available: orNull(version),
  from: orNull(version),
  to: orNull(version),
});

/** Whether version `a` is newer than version `b`; both like "1.11.0". */
export function isNewer(a: string, b: string): boolean {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (const [index, part] of left.entries()) {
    const other = right[index] ?? 0;
    if (part !== other) return part > other;
  }
  return false;
}

/**
 * Updates from the app (I10, docs/UPDATE.md). The API has no access to Docker, git or the host:
 * it leaves an empty file with a fixed name in one folder and reads what the service on the
 * host says in another one, which it cannot write to.
 */
@Injectable()
export class UpdateService {
  /** The folder with "requests" and "status"; null where there is none. */
  private readonly dir: string | null;

  constructor(
    @Inject(ENV) env: Env,
    private readonly twoFactor: TwoFactorService,
  ) {
    this.dir = env.UPDATE_DIR ?? null;
  }

  async info(now = new Date()): Promise<UpdateInfo> {
    const base: UpdateInfo = {
      configured: false,
      version: APP_VERSION,
      available: null,
      changelog: "",
      checkedAt: null,
      state: "idle",
      step: null,
      error: null,
      from: null,
      to: null,
      finishedAt: null,
    };
    // The requests first: the service writes its status before it takes a request away, so one
    // of the two is always seen.
    const update = await this.requestedAt("update");
    const check = await this.requestedAt("check");
    const status = await this.status();
    if (!status) return base;
    // After an update by hand the last check may still name the version that runs by now.
    const available =
      status.available !== null && isNewer(status.available, APP_VERSION) ? status.available : null;
    const info: UpdateInfo = {
      ...base,
      configured: true,
      available,
      changelog: available === null ? "" : await this.changelog(),
      checkedAt: status.checkedAt,
      state: status.state,
      step: status.state === "running" ? status.step : null,
      error: status.state === "failed" ? status.error : null,
      from: status.from,
      to: status.to,
      finishedAt: status.finishedAt,
    };
    if (status.state === "running") {
      const silent = now.getTime() - Date.parse(status.updatedAt) > SILENT_MS;
      return silent ? { ...info, state: "failed", step: null, error: "INTERRUPTED" } : info;
    }
    const since = update ?? check;
    if (since === null) return info;
    if (now.getTime() - since > ANSWER_MS) return { ...info, state: "failed", error: "NO_ANSWER" };
    return { ...info, state: update === null ? "checking" : "requested", error: null };
  }

  /** Asks the service to look for a new version. */
  async check(): Promise<UpdateInfo> {
    await this.idle();
    await this.request("check");
    return this.info();
  }

  /** Asks the service to install the version the admin saw. */
  async start(user: User, input: StartUpdateRequest): Promise<UpdateInfo> {
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    if (user.totpEnabledAt !== null) {
      if (!input.code || !(await this.twoFactor.verify(user.id, input.code))) {
        throw new ApiError(400, "INVALID_CODE", "The code is wrong");
      }
    }
    const info = await this.idle();
    if (info.available === null || info.available !== input.version) {
      throw new ApiError(409, "UPDATE_NOT_AVAILABLE", "This version does not wait any more");
    }
    await this.request("update");
    return this.info();
  }

  /** The state, once it is clear that the service is there and has nothing to do. */
  private async idle(): Promise<UpdateInfo> {
    const info = await this.info();
    if (!info.configured) {
      throw new ApiError(409, "UPDATE_NOT_SET_UP", "The update service is not set up");
    }
    if (info.state === "requested" || info.state === "running") {
      throw new ApiError(409, "UPDATE_RUNNING", "An update is running");
    }
    return info;
  }

  private async status(): Promise<z.output<typeof statusSchema> | null> {
    if (this.dir === null) return null;
    // Null: not set up.
    const values = await readStatusFile(join(this.dir, "status", "status"));
    const parsed = statusSchema.safeParse(values);
    return parsed.success ? parsed.data : null;
  }

  private async changelog(): Promise<string> {
    if (this.dir === null) return "";
    try {
      const text = await readFile(join(this.dir, "status", "changelog.md"), "utf8");
      return text.slice(0, CHANGELOG_CHARS).trim();
    } catch {
      return "";
    }
  }

  /** When this was asked for, in milliseconds; null while the service has nothing to take. */
  private async requestedAt(name: "check" | "update"): Promise<number | null> {
    if (this.dir === null) return null;
    try {
      return (await stat(join(this.dir, "requests", name))).mtimeMs;
    } catch {
      return null;
    }
  }

  private async request(name: "check" | "update"): Promise<void> {
    if (this.dir === null) return;
    const file = join(this.dir, "requests", name);
    try {
      // Anew each time: its age says how long the service has not answered.
      await rm(file, { force: true });
      await writeFile(file, "", { flag: "wx" });
    } catch {
      throw new ApiError(409, "UPDATE_NOT_SET_UP", "The folder for requests cannot be written to");
    }
  }
}
