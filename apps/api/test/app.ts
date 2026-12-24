// Helpers for HTTP tests: the real application on the worker's own database.
import { CSRF_HEADER } from "@hakerl/shared";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import request from "supertest";

import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/app.setup.js";
import { PrismaService } from "../src/database/prisma.service.js";
import type { User } from "../src/generated/prisma/client.js";
import { type CreateUserInput, UsersService } from "../src/users/users.service.js";

export const PASSWORD = "ein-langes-passwort";

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  /** Creates a user with the default test password unless another one is given. */
  createUser: (input: Partial<CreateUserInput> & { email: string }) => Promise<User>;
  /** Signs in and returns the session cookie for later requests. */
  login: (email: string, password?: string) => Promise<string>;
  close: () => Promise<void>;
}

/**
 * @param configure replaces parts of the application before it starts, e.g. the way to the AI
 *   by a stand-in: `(builder) => builder.overrideProvider(AiClient).useValue(fake)`
 */
export async function createTestApp(
  configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
): Promise<TestApp> {
  const moduleRef = await configure(Test.createTestingModule({ imports: [AppModule] })).compile();
  moduleRef.useLogger(false);
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  const users = app.get(UsersService);
  return {
    app,
    prisma: app.get(PrismaService),
    createUser: (input) =>
      users.create({ name: input.email.split("@")[0] ?? "user", password: PASSWORD, ...input }),
    login: async (email, password = PASSWORD) => {
      const response = await post(app, "/api/auth/login").send({ email, password }).expect(200);
      return sessionCookie(response);
    },
    close: () => app.close(),
  };
}

/**
 * A fresh client address per request (the API trusts one proxy hop). Without it every test would
 * share one address and run into the sign-in rate limit.
 */
function randomAddress(): string {
  const part = () => String(1 + Math.floor(Math.random() * 254));
  return `10.${part()}.${part()}.${part()}`;
}

/** A state-changing request with the CSRF header the web app always sends. */
export function post(app: NestExpressApplication, path: string) {
  return request(app.getHttpServer())
    .post(path)
    .set(CSRF_HEADER, "1")
    .set("X-Forwarded-For", randomAddress());
}

export function del(app: NestExpressApplication, path: string) {
  return request(app.getHttpServer())
    .delete(path)
    .set(CSRF_HEADER, "1")
    .set("X-Forwarded-For", randomAddress());
}

export function patch(app: NestExpressApplication, path: string) {
  return request(app.getHttpServer())
    .patch(path)
    .set(CSRF_HEADER, "1")
    .set("X-Forwarded-For", randomAddress());
}

export function put(app: NestExpressApplication, path: string) {
  return request(app.getHttpServer())
    .put(path)
    .set(CSRF_HEADER, "1")
    .set("X-Forwarded-For", randomAddress());
}

export function get(app: NestExpressApplication, path: string) {
  return request(app.getHttpServer()).get(path);
}

/** "hakerl_session=<token>" from a Set-Cookie header, ready for .set("Cookie", ...). */
export function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers["set-cookie"];
  const cookies = Array.isArray(header) ? (header as string[]) : [];
  const cookie = cookies.find((value) => value.startsWith("hakerl_session="));
  if (!cookie) throw new Error("Response set no session cookie");
  return cookie.split(";")[0] ?? "";
}

/**
 * Reduces a project to one plain column, for the tests that build their own board from
 * there. (The columns a new project starts with are tested in tasks.http.spec.ts.)
 *
 * @returns the id of the column that stays
 */
export async function oneColumn(t: TestApp, projectId: string, name = "Aufgaben"): Promise<string> {
  const [first, ...others] = await t.prisma.column.findMany({
    where: { projectId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!first) throw new Error("The project has no column");
  await t.prisma.column.deleteMany({ where: { id: { in: others.map((column) => column.id) } } });
  await t.prisma.column.update({ where: { id: first.id }, data: { name, isDone: false } });
  return first.id;
}
