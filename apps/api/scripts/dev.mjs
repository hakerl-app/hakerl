// Dev watch without the Nest CLI (which cannot load TypeScript 7.0):
// `tsc --watch` recompiles into dist/, `node --watch` restarts the server when dist/ changes.
// What runs in development is the same compiler output that runs in production.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const shell = process.platform === "win32";
const tscArgs = ["-p", "tsconfig.build.json"];

rmSync("dist", { recursive: true, force: true });
// First build synchronously so that dist/main.js exists before node starts. Type errors do not
// stop the emit; they are printed and the watcher keeps reporting them.
spawnSync("tsc", tscArgs, { stdio: "inherit", shell });
if (!existsSync("dist/main.js")) {
  console.error("dev: initial build produced no dist/main.js");
  process.exit(1);
}

// Load .env from the package or from the monorepo root. `--env-file-if-exists` must not be used
// here: in watch mode Node 22 tries to watch the missing file and crashes with ENOENT.
const envFileArgs = [".env", "../../.env"]
  .filter((file) => existsSync(file))
  .map((file) => `--env-file=${file}`);

const children = [
  spawn("tsc", [...tscArgs, "--watch", "--preserveWatchOutput"], { stdio: "inherit", shell }),
  spawn(
    process.execPath,
    ["--watch", "--watch-preserve-output", "--enable-source-maps", ...envFileArgs, "dist/main.js"],
    { stdio: "inherit" },
  ),
];

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = code;
}

for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
