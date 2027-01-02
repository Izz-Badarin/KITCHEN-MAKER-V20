import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const STRESS_SUITES = new Set(["test:largeParts", "test:tightMarginBack"]);

const args = new Set(process.argv.slice(2));
const mode = args.has("--all") ? "all" : args.has("--stress") ? "stress" : "fast";
const requestedConcurrency = Number(process.env.TEST_CONCURRENCY || 0);
const concurrency =
  mode === "stress"
    ? 1
    : requestedConcurrency > 0
      ? requestedConcurrency
      : Math.max(1, Math.min(4, os.cpus().length || 2));

const pkgPath = path.resolve(process.cwd(), "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const scripts = pkg.scripts ?? {};

const suiteNames = Object.keys(scripts)
  .filter((name) => name.startsWith("test:"))
  .filter((name) => name !== "test:stress" && name !== "test:all")
  .filter((name) => {
    if (mode === "all") return true;
    if (mode === "stress") return STRESS_SUITES.has(name);
    return !STRESS_SUITES.has(name);
  })
  .sort();

// Ensure node_modules/.bin is on PATH so bundled esbuild works directly.
const binDir = path.resolve(process.cwd(), "node_modules", ".bin");
const env = {
  ...process.env,
  PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`,
};

function runSuite(name, cmd) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, { shell: true, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      resolve({ name, ok: code === 0, ms: Date.now() - t0, stdout, stderr });
    });
    child.on("error", (err) => {
      resolve({ name, ok: false, ms: Date.now() - t0, stdout, stderr: `${stderr}\n${err.message}` });
    });
  });
}

const startAll = Date.now();
const failed = [];
let passed = 0;
let cursor = 0;

console.log(`Running ${suiteNames.length} test suites (mode=${mode}, concurrency=${concurrency})...\n`);

const SERIAL_SUITES = new Set(["test:nesting"]);
const parallelSuites = suiteNames.filter((name) => !SERIAL_SUITES.has(name));
const serialSuites = suiteNames.filter((name) => SERIAL_SUITES.has(name));

function recordResult(res) {
  if (res.ok) {
    passed++;
    console.log(`  PASS  ${res.name} (${res.ms}ms)`);
  } else {
    failed.push(res);
    console.error(`  FAIL  ${res.name} (${res.ms}ms)`);
    if (res.stdout) process.stderr.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }
}

async function worker() {
  while (cursor < parallelSuites.length) {
    const idx = cursor++;
    const name = parallelSuites[idx];
    const res = await runSuite(name, scripts[name]);
    recordResult(res);
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, parallelSuites.length || 1) }, () => worker()));
for (const name of serialSuites) {
  recordResult(await runSuite(name, scripts[name]));
}

const totalMs = Date.now() - startAll;
console.log(`\nSummary (${mode}): ${passed}/${suiteNames.length} passed, ${failed.length} failed (${(totalMs / 1000).toFixed(2)}s)`);

if (failed.length > 0) {
  console.error(`Failed suites: ${failed.map((f) => f.name).join(", ")}`);
  process.exit(1);
}
