import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answer, options } from "../scripts/antigravity-review.mjs";

test("Antigravity's agents only read files, and never in the home folder", () => {
  const args = options("review-docs", "Look");
  const { permissions } = JSON.parse(args[args.indexOf("--settings") + 1]);
  for (const path of [homedir(), "/System/Volumes/Data", "/private/tmp"])
    assert.ok(permissions.deny.includes(`read_file(${path})`), path);
  const line = args.join(" ");
  assert.match(line, /--agent review-docs .*--mode auto --sandbox/);
  assert.ok(!line.includes("--dangerously-skip-permissions"));
  for (const name of ["review-docs", "review-screens"]) {
    const file = new URL(`../.agents/agents/${name}.md`, import.meta.url);
    assert.match(
      readFileSync(file, "utf8"),
      /\ntools:\n {2}- read_file\nexcludeDefaultComponents: true\n---\n/,
    );
  }
});

test("a report has no local paths, and a failed run is not a report", () => {
  const temp = "/private/t";
  const folder = `${temp}/today`;
  const json = (value) => JSON.stringify({ status: "SUCCESS", ...value });
  const response = `[a](file://${folder}/a.ts), ${folder}/b.ts, /t/today/c.ts, ${folder}, ${temp}/screens/1-x.png and ${homedir()}/d\n`;
  assert.equal(
    answer(json({ response }), 0, temp),
    "[a](a.ts), b.ts, c.ts, ., screens/1-x.png and ~/d",
  );
  for (const bad of ["", "oops", json({}), json({ response: " " })])
    assert.throws(() => answer(bad, 0, temp), /no answer/);
  assert.throws(() => answer(json({ response }), 1, temp), /no answer/);
  assert.throws(
    () => answer(json({ status: "ERROR", response, error: "Quota" }), 0, temp),
    /Quota/,
  );
});

// Runs the script with stand-ins for gh, git and agy. This one answers with what it got.
test("both reviews run beside the clone, and one failure keeps the other", () => {
  const bin = mkdtempSync(join(tmpdir(), "agy-test-"));
  // Not tmpdir(), because on Linux that is /tmp, which is closed to Antigravity.
  const temp = mkdtempSync("/var/tmp/agy-test-");
  const pr = {
    title: "T",
    body: "B",
    headRefOid: "f00",
    author: { login: "me" },
  };
  const report = `require("fs").readdirSync(".").sort().join(" ") + " | " + require("fs").readdirSync("screens").join(" ") + " | " + !!process.env.SECRET`;
  const tools = {
    gh: `case "$*" in *user*) echo me;; *) echo '${JSON.stringify(pr)}';; esac`,
    git: "echo base",
    agy: `"${process.execPath}" -e 'console.log(JSON.stringify({status: "SUCCESS", response: process.argv[1] + ": " + ${report}}))' "$4"`,
  };
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const images = ["x", "y"].map((folder) => {
    mkdirSync(join(bin, folder));
    writeFileSync(join(bin, folder, "a.png"), folder);
    return join(bin, folder, "a.png");
  });
  const path = new URL("../scripts/antigravity-review.mjs", import.meta.url)
    .pathname;
  const run = () =>
    execFileSync(process.execPath, [path, "5", ...images], {
      encoding: "utf8",
      env: { PATH: `${bin}:/bin:/usr/bin`, TMPDIR: temp, SECRET: "s3cret" },
    });
  const seen = ".agents screens | 1-a.png 2-a.png | false";
  assert.equal(
    run(),
    `Antigravity reviewed f00 with gemini-helium-medium.\n\n## Documents\n\nreview-docs: ${seen}\n\n## Screens\n\nreview-screens: ${seen}\n\n<!-- antigravity -->\n`,
  );
  writeFileSync(
    join(bin, "agy"),
    `#!/bin/sh\n[ "$4" = review-docs ] && echo '{"status":"SUCCESS","response":"Fine."}' || echo '{"status":"ERROR","error":"Quota"}'\n`,
  );
  assert.match(run(), /Documents\n\nFine\.\n\n## Screens\n\nNOT RUN\. Quota/);
  assert.deepEqual(readdirSync(temp), [], "leaves nothing behind");
});
