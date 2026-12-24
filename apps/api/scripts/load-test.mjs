// Load test (docs/ENTWICKLUNG.md, "Messlauf mit großen Mengen"): fills a database of its own with
// 20 people, 200 projects and 20,000 tasks, starts the built API on it and measures the requests
// of the pages, first one after the other, then with 20 people at the same time.
//
//   pnpm build && node apps/api/scripts/load-test.mjs            fill and measure
//   node apps/api/scripts/load-test.mjs --keep                   measure again without filling
//
// LOAD_DATABASE_URL names the database; its name has to end in "_load". Everything in it is
// emptied. Nothing leaves the machine: AI and deliveries are stand-ins.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { Client } = createRequire(import.meta.url)("pg");
const api = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const url =
  process.env["LOAD_DATABASE_URL"] ?? "postgresql://hakerl:hakerl@localhost:5432/hakerl_load";
if (!new URL(url).pathname.endsWith("_load")) {
  console.error("Der Name der Datenbank muss auf _load enden.");
  process.exit(1);
}
const PORT = Number(process.env["LOAD_PORT"] ?? 3190);
const base = `http://127.0.0.1:${PORT}/api`;
const PEOPLE = 20;
/** The time 95 of 100 requests may take. */
const LIMIT_MS = 500;
const env = {
  ...process.env,
  NODE_ENV: "test",
  DATABASE_URL: url,
  PORT: String(PORT),
  LOGIN_RATE_LIMIT: "1000",
  APP_SECRET: "nur-fuer-den-messlauf-0123456789abcdef0123456789",
  AI_STUB: "1",
  DELIVERY_STUB: "1",
  ATTACHMENTS_DIR: mkdtempSync(join(tmpdir(), "hakerl-load-")),
};

function run(...args) {
  const result = spawnSync("pnpm", args, { cwd: api, env, stdio: ["ignore", "ignore", "inherit"] });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const FILL = `
  -- People: like the first example account, with the same password.
  INSERT INTO users (id, email, name, initials, password_hash, updated_at)
  SELECT gen_random_uuid(), 'person' || n || '@hakerl.example', 'Person ' || n, 'P' || n,
         (SELECT password_hash FROM users WHERE email = 'anna.kern@hakerl.example'), now()
  FROM generate_series(1, ${PEOPLE}) n;
  CREATE TEMP TABLE p AS
    SELECT id, row_number() OVER (ORDER BY email) - 1 AS n FROM users WHERE email LIKE 'person%';
  INSERT INTO customers (id, name, code, updated_at)
  SELECT gen_random_uuid(), 'Kunde ' || n, 'K' || n, now() FROM generate_series(1, 50) n;
  CREATE TEMP TABLE k AS SELECT id, row_number() OVER () - 1 AS n FROM customers;
  INSERT INTO labels (id, name, color, updated_at)
  SELECT gen_random_uuid(), 'Label ' || n, (ARRAY['blau','rot','gruen'])[1 + n % 3], now()
  FROM generate_series(1, 30) n;
  CREATE TEMP TABLE l AS SELECT id, row_number() OVER () - 1 AS n FROM labels;

  -- 200 projects: every tenth is private, and one of them ("Projekt 1") has a huge board.
  INSERT INTO projects (id, name, kind, visibility, owner_id, customer_id, updated_at)
  SELECT gen_random_uuid(), 'Projekt ' || n, 'PROJECT',
         (CASE WHEN n % 10 = 0 THEN 'PRIVATE' ELSE 'TEAM' END)::project_visibility,
         (SELECT id FROM p WHERE p.n = g.n % ${PEOPLE}), (SELECT id FROM k WHERE k.n = g.n % 50), now()
  FROM generate_series(1, 200) g(n);
  CREATE TEMP TABLE pr AS
    SELECT id, substring(name from 9)::int AS n FROM projects WHERE name LIKE 'Projekt %';
  INSERT INTO columns (id, project_id, name, position, is_done, updated_at)
  SELECT gen_random_uuid(), pr.id, c.name, c.pos, c.pos = 3, now()
  FROM pr, (VALUES ('Offen', 0), ('In Arbeit', 1), ('Wartet', 2), ('Erledigt', 3)) c(name, pos);

  -- 20,000 tasks: 1,000 in the first project, the rest spread over the others.
  CREATE TEMP TABLE t AS
    SELECT gen_random_uuid() AS id, n, CASE WHEN n <= 1000 THEN 1 ELSE 2 + n % 199 END AS project,
           CASE WHEN n % 2 = 0 THEN 3 ELSE (n / 2) % 3 END AS pos
    FROM generate_series(1, 20000) n;
  INSERT INTO tasks (id, project_id, column_id, title, description, done, done_at, priority, starred,
                     due_date, start_date, estimate_minutes, position, creator_id, created_at, updated_at)
  SELECT t.id, pr.id, c.id, 'Aufgabe ' || t.n || (ARRAY[' Router tauschen',' Angebot schreiben',
           ' Server aktualisieren',' Drucker einrichten',' Rechnung prüfen'])[1 + t.n % 5],
         repeat('Beschreibung mit etwas Text, wie sie im Alltag vorkommt. ', 1 + t.n % 8),
         t.pos = 3, CASE WHEN t.pos = 3 THEN now() - (t.n % 200) * interval '1 day' END,
         (ARRAY['NONE','LOW','MEDIUM','HIGH'])[1 + t.n % 4]::task_priority, t.n % 23 = 0,
         CASE WHEN t.n % 3 > 0 THEN current_date + (t.n % 90) - 20 END,
         CASE WHEN t.n % 6 = 1 THEN current_date + (t.n % 90) - 25 END,
         CASE WHEN t.n % 2 = 1 THEN 30 * (1 + t.n % 10) END,
         row_number() OVER (PARTITION BY c.id ORDER BY t.n) - 1,
         (SELECT id FROM p WHERE p.n = t.n % ${PEOPLE}), now() - (t.n % 300) * interval '1 day', now()
  FROM t JOIN pr ON pr.n = t.project JOIN columns c ON c.project_id = pr.id AND c.position = t.pos;
  INSERT INTO task_assignees (task_id, user_id)
  SELECT t.id, p.id FROM t JOIN p ON p.n = (t.n / 3) % ${PEOPLE} WHERE t.n % 5 > 0;
  INSERT INTO task_labels (task_id, label_id)
  SELECT t.id, l.id FROM t JOIN l ON l.n = t.n % 30 OR l.n = (t.n / 7) % 30;
  INSERT INTO subtasks (id, task_id, title, done, position, updated_at)
  SELECT gen_random_uuid(), t.id, 'Schritt ' || s, s = 1, s - 1, now()
  FROM t, generate_series(1, 3) s;
  INSERT INTO comments (id, task_id, author_id, body, created_at)
  SELECT gen_random_uuid(), t.id, p.id, 'Kommentar mit einem Satz dazu, Nummer ' || t.n, now()
  FROM t, generate_series(1, 2) s JOIN p ON p.n = s;
  INSERT INTO task_events (id, task_id, project_id, actor_id, kind, created_at)
  SELECT gen_random_uuid(), t.id, pr.id, p.id, (ARRAY['CREATED','MOVED','DONE','REOPENED','MOVED'])[s]::task_event_kind,
         now() - s * interval '1 hour'
  FROM t JOIN pr ON pr.n = t.project, generate_series(1, 5) s JOIN p ON p.n = s;
  INSERT INTO time_entries (id, task_id, user_id, day, minutes)
  SELECT gen_random_uuid(), t.id, p.id, current_date - (t.n % 300), 15 * (1 + t.n % 12)
  FROM t JOIN p ON p.n = t.n % ${PEOPLE} WHERE t.n % 2 = 0;
  UPDATE tasks SET logged_minutes = e.sum
  FROM (SELECT task_id, sum(minutes) AS sum FROM time_entries GROUP BY 1) e WHERE e.task_id = tasks.id;
  INSERT INTO notifications (id, user_id, type, task_id, title, created_at)
  SELECT gen_random_uuid(), p.id, 'COMMENT', t.id, 'Aufgabe ' || t.n, now() - t.n * interval '1 minute'
  FROM t JOIN p ON p.n = t.n % ${PEOPLE};
`;

const db = new Client({ connectionString: url });
async function fill() {
  run("exec", "prisma", "migrate", "deploy");
  await db.connect();
  const { rows } = await db.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  await db.query(`TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(", ")} CASCADE`);
  run("exec", "node", "dist/seed.js");
  await db.query(FILL);
  await db.query("VACUUM ANALYZE");
}

const HEADERS = { "content-type": "application/json", "x-hakerl-request": "1" };
async function signIn(n) {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ email: `person${n}@hakerl.example`, password: "hakerl-beispiel-2026" }),
  });
  if (response.status !== 200) throw new Error(`Anmeldung ${n}: ${response.status}`);
  return { ...HEADERS, cookie: response.headers.getSetCookie()[0].split(";")[0] };
}

async function timed(headers, { path, method = "GET", body }) {
  const start = performance.now();
  const response = await fetch(`${base}${path()}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body()) } : {}),
  });
  const bytes = (await response.arrayBuffer()).byteLength;
  if (!response.ok) throw new Error(`${method} ${path()}: ${response.status}`);
  return { ms: performance.now() - start, bytes };
}

const at = (sorted, share) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
const pick = (list) => list[Math.floor(Math.random() * list.length)];

if (!process.argv.includes("--keep")) {
  const start = performance.now();
  await fill();
  console.log(`Datenbank gefüllt in ${Math.round((performance.now() - start) / 1000)} s`);
} else await db.connect();

const server = spawn("node", ["dist/main.js"], {
  cwd: api,
  env,
  stdio: ["ignore", "ignore", "inherit"],
});
let p95;
try {
  for (let i = 0; ; i += 1) {
    if (
      await fetch(`${base}/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (i > 60) throw new Error("Die API startet nicht.");
    await new Promise((done) => setTimeout(done, 500));
  }
  const ids = async (sql) => (await db.query(sql)).rows.map((row) => row.id);
  const [huge] = await ids("SELECT id FROM projects WHERE name = 'Projekt 1'");
  const projects = await ids(
    "SELECT id FROM projects WHERE visibility = 'TEAM' AND kind = 'PROJECT' AND name <> 'Projekt 1'",
  );
  const tasks = await ids(
    "SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.visibility = 'TEAM' AND NOT t.done AND p.name <> 'Projekt 1'",
  );
  const requests = [
    { name: "Projekte", path: () => "/projects" },
    { name: "Board, 100 Aufgaben", path: () => `/projects/${pick(projects)}/board` },
    { name: "Board, 1000 Aufgaben", path: () => `/projects/${huge}/board` },
    { name: "Aufgabe", path: () => `/tasks/${pick(tasks)}` },
    { name: "Verlauf", path: () => `/tasks/${pick(tasks)}/history` },
    { name: "Mein Tag", path: () => "/my-day" },
    ...["planned", "important", "assigned", "overdue", "matrix", "counts"].map((view) => ({
      name: `Ansicht ${view}`,
      path: () => `/views/${view}`,
    })),
    {
      name: "Suche",
      path: () => `/search?q=${pick(["Router", "Angebot 1", "Kommentar", "Rechnung 77"])}`,
    },
    { name: "Nachrichten", path: () => "/notifications" },
    {
      name: "Aufgabe ändern",
      method: "PATCH",
      path: () => `/tasks/${pick(tasks)}`,
      body: () => ({
        title: `Geändert ${Math.round(Math.random() * 1000)}`,
        priority: pick(["LOW", "HIGH"]),
      }),
    },
    {
      name: "Aufgabe anlegen",
      method: "POST",
      path: () => `/projects/${pick(projects)}/tasks`,
      body: () => ({ title: "Neu im Messlauf" }),
    },
  ];
  const people = await Promise.all(Array.from({ length: PEOPLE }, (_, n) => signIn(n + 1)));

  const measured = new Map(
    requests.map((request) => [request.name, { alone: [], busy: [], bytes: 0 }]),
  );
  for (const request of requests) {
    await timed(people[0], request);
    for (let i = 0; i < 10; i += 1) {
      const { ms, bytes } = await timed(pick(people), request);
      measured.get(request.name).alone.push(ms);
      measured.get(request.name).bytes = Math.max(measured.get(request.name).bytes, bytes);
    }
  }
  // Everybody opens another page every two to four seconds: far more than on a normal day.
  const until = performance.now() + 40_000;
  let count = 0;
  await Promise.all(
    people.map(async (headers) => {
      await new Promise((done) => setTimeout(done, Math.random() * 3000));
      while (performance.now() < until) {
        const request = pick(requests);
        measured.get(request.name).busy.push((await timed(headers, request)).ms);
        count += 1;
        await new Promise((done) => setTimeout(done, 2000 + Math.random() * 2000));
      }
    }),
  );

  const sorted = (list) => list.toSorted((a, b) => a - b);
  const all = sorted([...measured.values()].flatMap(({ busy }) => busy));
  p95 = Math.round(at(all, 0.95));
  console.log(`\n${count} Anfragen von ${PEOPLE} Personen in 40 s. Zeiten in ms.\n`);
  console.log("| Anfrage | allein | bei 20 Personen | längste | Größe |");
  console.log("| --- | ---: | ---: | ---: | ---: |");
  for (const [name, { alone, busy, bytes }] of measured) {
    const cells = [at(sorted(alone), 0.5), at(sorted(busy), 0.5) ?? 0, Math.max(0, ...busy)];
    console.log(
      `| ${name} | ${cells.map((ms) => String(Math.round(ms))).join(" | ")} | ${Math.round(bytes / 1024)} KB |`,
    );
  }
} finally {
  server.kill("SIGTERM");
  await db.end();
}
console.log(`\n95 von 100 Anfragen brauchen höchstens ${p95} ms (Ziel: ${LIMIT_MS} ms).`);
if (p95 > LIMIT_MS) process.exitCode = 1;
