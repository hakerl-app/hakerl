// Loads example data: `pnpm seed` (development, runs through tsx) or
// `SEED_DEMO_DATA=yes node dist/seed.js` (container image). Idempotent: existing entries stay.
//
// The example accounts share one well-known password. That is fine for a pilot with example
// data and for tests, and dangerous on a real system, so production needs an explicit yes.
import "reflect-metadata";

import { loadEnv } from "./config/env.js";
import { PrismaService } from "./database/prisma.service.js";
import { DEMO_PROJECT_NAME, seedDemoProject } from "./seed-demo-project.js";
import { UsersService } from "./users/users.service.js";

export const DEMO_PASSWORD = "hakerl-beispiel-2026";

const DEMO_USERS = [
  { email: "anna.kern@hakerl.example", name: "Anna Kern", role: "ADMIN" },
  { email: "max.steiner@hakerl.example", name: "Max Steiner", role: "MEMBER" },
  { email: "tom.berger@hakerl.example", name: "Tom Berger", role: "MEMBER" },
] as const;

const env = loadEnv();
if (env.NODE_ENV === "production" && process.env["SEED_DEMO_DATA"] !== "yes") {
  console.error(
    "[seed] Beispielkonten mit bekanntem Passwort werden in einem Produktivsystem nicht angelegt.",
  );
  console.error(
    "[seed] Für einen Pilotbetrieb mit Beispieldaten noch einmal mit SEED_DEMO_DATA=yes starten.",
  );
  process.exit(1);
}

const password = process.env["SEED_PASSWORD"] ?? DEMO_PASSWORD;
const prisma = new PrismaService(env);
try {
  await prisma.onModuleInit();
  const users = new UsersService(prisma);
  const ids: string[] = [];
  for (const user of DEMO_USERS) {
    const existing = await users.findByEmail(user.email);
    if (existing) {
      console.log(`[seed] ${user.email} gibt es schon.`);
      ids.push(existing.id);
    } else {
      ids.push((await users.create({ ...user, password })).id);
      console.log(`[seed] ${user.role === "ADMIN" ? "Admin" : "Mitglied"} ${user.email} angelegt.`);
    }
  }
  console.log(`[seed] Die Beispielkonten melden sich mit dem Passwort „${password}“ an.`);

  // The example project of the design: four columns, eight tasks (design guide).
  const [anna = "", max = "", tom = ""] = ids;
  const created = await seedDemoProject(prisma, { anna, max, tom });
  console.log(
    created
      ? `[seed] Beispielprojekt „${DEMO_PROJECT_NAME}“ angelegt.`
      : `[seed] Das Beispielprojekt „${DEMO_PROJECT_NAME}“ gibt es schon.`,
  );
} finally {
  await prisma.onModuleDestroy();
}
