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
import { answer, options, poster } from "../scripts/antigravity-review.mjs";

test("Antigravity's agents only read files, and never in the home folder", () => {
  const args = options("review-docs", "Look");
  const { permissions } = JSON.parse(args[args.indexOf("--settings") + 1]);
  for (const path of [homedir(), "/System/Volumes/Data", "/private/tmp"])
    assert.ok(permissions.deny.includes(`read_file(${path})`), path);
  assert.ok(permissions.deny.includes("mcp(*)"), "nor use GitHub");
  assert.deepEqual(permissions.allow, []);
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

// Antigravity's own list of the tools it is connected to.
function connected(home) {
  const folder = join(home, ".gemini/antigravity-cli/mcp");
  for (const tool of [
    ...["github/pull_request_review_write", "github/merge_pull_request"],
    ...["github/push_files", "mail/send"],
  ]) {
    mkdirSync(join(folder, tool, ".."), { recursive: true });
    writeFileSync(join(folder, `${tool}.json`), "{}");
  }
  return folder;
}

test("the agent that posts can only post a review", () => {
  const folder = connected(mkdtempSync(join(tmpdir(), "agy-test-")));
  const deny = poster(folder);
  for (const rule of [
    ...["read_file(*)", "write_file(*)", "command(*)", "read_url(*)"],
    ...[
      "mcp(github/merge_pull_request)",
      "mcp(github/push_files)",
      "mcp(mail/*)",
    ],
  ])
    assert.ok(deny.includes(rule), rule);
  assert.ok(!deny.join().includes("pull_request_review_write"));
  assert.throws(() => poster(join(folder, "mail")));
});

// Runs the script with stand-ins for gh, git and agy. A reviewer answers with what it
// got, and the agent that posts leaves its text where gh finds it.
test("both reviews run beside the clone, and the report is posted", () => {
  const bin = mkdtempSync(join(tmpdir(), "agy-test-"));
  connected(bin);
  // Not tmpdir(), because on Linux that is /tmp, which is closed to Antigravity.
  const temp = mkdtempSync("/var/tmp/agy-test-");
  const pr = {
    title: "T",
    body: "B",
    headRefOid: "f00",
    author: { login: "me" },
  };
  const write = (name, script) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  write(
    "gh",
    `case "$*" in *user*) echo me;; *reviews*) cat "${bin}/posted";; *full_name*) echo o/r;; *) echo '${JSON.stringify(pr)}';; esac`,
  );
  write("git", "echo base");
  const agy = (fail, posted) => {
    writeFileSync(
      join(bin, "agy.cjs"),
      `const fs = require("fs"), [, , , prompt, , agent] = process.argv;
let response = agent + ": " + prompt.replace(process.cwd(), "HERE") + " | " + fs.readdirSync(".").sort().join(" ") + " | " + fs.readdirSync("screens").join(" ") + " | " + !!process.env.SECRET;
if (agent === "post") {
  const { body, ...rest } = JSON.parse(prompt.slice(prompt.indexOf("{")));
  fs.writeFileSync("${bin}/posted", JSON.stringify({ state: "COMMENTED", user: { login: "me" }, html_url: rest.owner + "/" + rest.repo + "#" + rest.pullNumber, body: ${posted} }));
}
console.log(JSON.stringify(agent === "${fail}" ? { status: "ERROR", error: "Quota" } : { status: "SUCCESS", response }));`,
    );
    write("agy", `exec "${process.execPath}" "${bin}/agy.cjs" "$@"`);
  };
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
      env: {
        ...{ PATH: `${bin}:/bin:/usr/bin`, TMPDIR: temp, HOME: bin },
        SECRET: "s3cret",
      },
    });
  const posted = () => JSON.parse(readFileSync(join(bin, "posted"))).body;

  agy("", "body");
  assert.equal(run(), "Posted as me: o/r#5\n");
  const seen = ".agents request.md screens | 1-a.png 2-a.png | false";
  assert.equal(
    posted(),
    `Antigravity reviewed f00 with gemini-helium-medium.\n\n## Documents\n\nreview-docs: Review PR 5 in HERE. | ${seen}\n\n## Screens\n\nreview-screens: Review PR 5 in HERE. Screenshots: 1-a.png, 2-a.png | ${seen}\n\n<!-- antigravity -->`,
  );
  agy("review-screens", "body");
  run();
  assert.match(
    posted(),
    /## Documents\n\nreview-docs.*\n\n## Screens\n\nNOT RUN\. Quota/,
  );
  // Changed on the way, or not posted: the report is printed instead.
  agy("", '"Approved"');
  assert.match(
    run(),
    /^NOT POSTED\. The last review.*\n\nAntigravity reviewed f00/,
  );
  agy("post", "body");
  assert.match(run(), /^NOT POSTED\. Quota\n\nAntigravity reviewed f00/);
  assert.deepEqual(readdirSync(temp), [], "leaves nothing behind");
});
