import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runShell } from "./lib/shell-sandbox";

const initial = process.cwd();
const fixture = mkdtempSync(join(tmpdir(), "nightcode-isolation-"));
try {
  process.chdir(fixture);
  writeFileSync("fixture.ts", "original");
  writeFileSync(".env", "private");
  process.env.NIGHTCODE_SENTINEL = "private";
  const result = await runShell([
    "set -eu",
    "test $(id -u) = 65534",
    "test ! -e .env",
    'test -z "${NIGHTCODE_SENTINEL:-}"',
    "test ! -e /var/run/docker.sock",
    "test ! -e /sys/class/net/eth0",
    "test $(cat fixture.ts) = original",
    "echo changed > fixture.ts",
  ].join("\n"));
  assert(result.sandboxed);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(readFileSync("fixture.ts", "utf8"), "original");
  console.log("Container isolation smoke passed");
} finally {
  process.chdir(initial);
  rmSync(fixture, { recursive: true, force: true });
}
