import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");
test("only phone builds use the live server by default", () => {
  const server = read("scripts/phone-server.txt").trim();
  assert.match(server, /^https:\/\/[a-z0-9.-]+$/);
  const files = execFileSync("git", ["ls-files", "-z"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => /\.(sh|ts|tsx|mjs|js|json|jsonc|yml|swift)$/.test(f))
    .filter((f) => f !== "test/phone-server.test.mjs");
  assert.deepEqual(
    files.filter((f) => read(f).includes(server)),
    [],
  );
  assert.deepEqual(
    files.filter((f) => read(f).includes("phone-server.txt")).sort(),
    [
      ".github/workflows/verify.yml",
      "scripts/build-phone.sh",
      "scripts/testflight.sh",
    ],
  );
});
