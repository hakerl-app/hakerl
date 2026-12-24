import { Injectable, Module, type Type } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";

import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/app.setup.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { HealthCheck, type HealthIndicator } from "../src/health/health-indicator.js";

@HealthCheck("broken")
@Injectable()
class BrokenIndicator implements HealthIndicator {
  check(): Promise<void> {
    return Promise.reject(new Error("secret connection string must not leak"));
  }
}

@Module({ providers: [BrokenIndicator] })
class BrokenModule {}

/** Stands in for a database that accepted the connection at startup and then went away. */
const unreachableDatabase = {
  $queryRaw: () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.5:5432")),
};

interface AppOptions {
  extraImports?: Type[];
  database?: object;
}

async function createApp(options: AppOptions = {}): Promise<NestExpressApplication> {
  const builder = Test.createTestingModule({
    imports: [AppModule, ...(options.extraImports ?? [])],
  });
  if (options.database) {
    builder.overrideProvider(PrismaService).useValue(options.database);
  }
  const moduleRef = await builder.compile();
  moduleRef.useLogger(false);
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return app;
}

describe("GET /api/health", () => {
  let app: NestExpressApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("answers 200 and reports the database as reachable", async () => {
    app = await createApp();
    const response = await request(app.getHttpServer()).get("/api/health").expect(200);

    expect(response.body).toEqual({ status: "ok", checks: { database: "ok" } });
    expect(response.headers["cache-control"]).toBe("no-store");
    // helmet is active and Express does not announce itself
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("answers 503 when the database is unreachable and does not leak the reason", async () => {
    app = await createApp({ database: unreachableDatabase });
    const response = await request(app.getHttpServer()).get("/api/health").expect(503);

    expect(response.body).toEqual({ status: "error", checks: { database: "error" } });
    expect(JSON.stringify(response.body)).not.toContain("ECONNREFUSED");
  });

  it("answers 503 when any other check fails", async () => {
    app = await createApp({ extraImports: [BrokenModule] });
    const response = await request(app.getHttpServer()).get("/api/health").expect(503);

    expect(response.body).toEqual({
      status: "error",
      checks: { database: "ok", broken: "error" },
    });
    expect(JSON.stringify(response.body)).not.toContain("secret");
  });

  it("is only reachable under the global prefix", async () => {
    app = await createApp();
    await request(app.getHttpServer()).get("/health").expect(404);
  });

  it("exposes no version or other details to anonymous callers", async () => {
    app = await createApp();
    const response = await request(app.getHttpServer()).get("/api/health").expect(200);
    expect(Object.keys(response.body as object).sort()).toEqual(["checks", "status"]);
  });

  it("trusts one proxy hop", async () => {
    app = await createApp();
    // The Express instance, not Nest's DI container (app.get() would look up a provider).
    expect(app.getHttpAdapter().getInstance().get("trust proxy")).toBe(1);
  });
});
