import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const script = join(root, "scripts/phone-server.sh");
const server = (cwd, chosen = "") => {
  const { status, stdout } = spawnSync("bash", [script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, EXPO_PUBLIC_SERVER: chosen },
  });
  return status ? null : stdout.trim();
};
test("only this app's phone builds use the live server by default", () => {
  const mobile = join(root, "mobile");
  const live = server(mobile);
  assert.match(live, /^https:\/\/[a-z0-9.-]+$/);
  assert.equal(server(mobile, "https://own.example"), "https://own.example");
  // Another deployment's app would send its people's sign-ins there.
  const other = mkdtempSync(join(tmpdir(), "today-other-"));
  try {
    writeFileSync(
      join(other, "app.json"),
      JSON.stringify({
        expo: { ios: { bundleIdentifier: "com.example.app" } },
      }),
    );
    assert.equal(server(other), null);
    assert.equal(server(other, "https://own.example"), "https://own.example");
  } finally {
    rmSync(other, { recursive: true });
  }
  const files = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => /\.(sh|ts|tsx|mjs|js|json|jsonc|yml|swift)$/.test(f))
    .filter((f) => !/phone-server/.test(f));
  const uses = (text) =>
    files.filter((f) => readFileSync(join(root, f), "utf8").includes(text));
  assert.deepEqual(uses(live), []);
  assert.deepEqual(uses("phone-server").sort(), [
    "scripts/build-phone.sh",
    "scripts/testflight.sh",
  ]);
});
