import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  allocate,
  buildDate,
  label,
  collect,
  index,
  artifactIndex,
} from "../scripts/build.mjs";
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "today-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("New York date, concurrent reservations, PR labeling and numeric Apple versions", (t) => {
  const root = scratch(t);
  const day = buildDate(new Date("2026-12-28T04:59:00Z"));
  assert.equal(day, "2026-12-27");
  assert.equal(allocate(root, day).id, "261227.01");
  const next = allocate(root, day, "20");
  assert.equal(next.id, "261227.02-PR20");
  assert.equal(next.version, "261227.02");
  assert.equal(allocate(root, "2026-12-28").id, "261228.01");
  assert.equal(allocate(root, day, "20", 132).id, "261227.132-PR20");
  assert.throws(() => label(day, 1, "../1"));
});
test("catalog keeps same-named shots separate and leaves logs out", (t) => {
  const root = scratch(t),
    source = join(root, "results"),
    archive = join(root, "screenshots");
  const { dir } = allocate(archive, "2026-12-27");
  for (const name of ["first", "second"]) {
    mkdirSync(join(source, name), { recursive: true });
    writeFileSync(join(source, name, "a & b.png"), name);
  }
  writeFileSync(join(source, "build.log"), "test");
  collect(dir, source, "native");
  assert.throws(() => collect(dir, source, "native"), { code: "EEXIST" });
  index(archive);
  const html = readFileSync(join(archive, "index.html"), "utf8");
  assert.equal(html.match(/<img /g).length, 2);
  assert.match(html, /a%20%26%20b.png/);
  assert.doesNotMatch(html, /build.log/);
  artifactIndex(archive);
  assert.match(
    readFileSync(join(archive, "index.html"), "utf8"),
    /261227.01\/native\//,
  );
});
