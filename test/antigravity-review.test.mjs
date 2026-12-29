import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  const { allow, deny } = poster(folder);
  assert.deepEqual(allow, ["mcp(github/pull_request_review_write)"]);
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
  const file = new URL("../.agents/agents/post.md", import.meta.url);
  assert.match(
    readFileSync(file, "utf8"),
    /\ntools: \[\]\n[^]*`event` set to `COMMENT`/,
  );
});

// Runs the script with stand-ins for gh, git and agy.
function setup() {
  const bin = mkdtempSync(join(tmpdir(), "agy-test-"));
  // Not tmpdir(), because on Linux that is /tmp, which is closed to Antigravity.
  const temp = mkdtempSync("/var/tmp/agy-test-");
  connected(bin);
  const write = (name, script) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const path = new URL("../scripts/antigravity-review.mjs", import.meta.url)
    .pathname;
  const run = (...args) => {
    const { status, stdout } = spawnSync(
      process.execPath,
      [path, "5", ...args],
      {
        encoding: "utf8",
        env: {
          ...{ PATH: `${bin}:/bin:/usr/bin`, TMPDIR: temp, HOME: bin },
          SECRET: "s3cret",
        },
      },
    );
    assert.deepEqual(readdirSync(temp), [], "leaves nothing behind");
    return { status, out: stdout.trim() };
  };
  const agy = (script) => {
    writeFileSync(
      join(bin, "agy.cjs"),
      `const fs = require("fs"), [, , , prompt, , agent] = process.argv;\n${script}`,
    );
    write("agy", `exec "${process.execPath}" "${bin}/agy.cjs" "$@"`);
  };
  return { bin, write, run, agy };
}

test("both reviews run beside the clone, and one failure keeps the other", () => {
  const { bin, write, run, agy } = setup();
  const pr = {
    title: "T",
    body: "B",
    headRefOid: "f00",
    author: { login: "me" },
  };
  write(
    "gh",
    `case "$*" in *user*) echo me;; *) echo '${JSON.stringify(pr)}';; esac`,
  );
  write("git", "echo base");
  const images = ["x", "y"].map((folder) => {
    mkdirSync(join(bin, folder));
    writeFileSync(join(bin, folder, "a.png"), folder);
    return join(bin, folder, "a.png");
  });
  // Each answers with what it got.
  const seen = `const response = [agent, prompt.replace(process.cwd(), "HERE"), fs.readdirSync(".").sort(), fs.readdirSync("screens"), process.env.SECRET].join("|");`;
  agy(`${seen} console.log(JSON.stringify({ status: "SUCCESS", response }));`);
  const got = ".agents,request.md,screens|1-a.png,2-a.png|";
  assert.deepEqual(run(...images), {
    status: 0,
    out: `Antigravity reviewed f00 with gemini-helium-medium.\n\n## Documents\n\nreview-docs|Review PR 5 in HERE.|${got}\n\n## Screens\n\nreview-screens|Review PR 5 in HERE. Screenshots: 1-a.png, 2-a.png|${got}\n\n<!-- antigravity -->`,
  });
  agy(
    `console.log(JSON.stringify(agent === "review-docs" ? { status: "SUCCESS", response: "Fine." } : { status: "ERROR", error: "Quota" }));`,
  );
  assert.match(
    run(...images).out,
    /Documents\n\nFine\.\n\n## Screens\n\nNOT RUN\. Quota/,
  );
});

test("only the report counts as posted, whatever the agent says", () => {
  const { bin, write, run, agy } = setup();
  const file = (name) => join(bin, name);
  const report =
    "Antigravity reviewed f00 with g.\n\nFine.\n\n<!-- antigravity -->";
  writeFileSync(file("report.md"), `${report}\n`);
  const pr = { user: { login: "me" }, base: { repo: { full_name: "o/r" } } };
  write(
    "gh",
    `case "$*" in *graphql*) cat "${bin}/threads";; *reviews*) cat "${bin}/reviews";; *user*) echo me;; *) echo '${JSON.stringify(pr)}';; esac`,
  );
  const old = { id: 1, state: "COMMENTED", body: report, commit_id: "f00" };
  const post = (change = {}, then = "") => {
    writeFileSync(file("threads"), '{"id":"T","isResolved":false}');
    writeFileSync(file("reviews"), `${JSON.stringify(old)}\n`);
    agy(`const { body, commitID } = JSON.parse(prompt);
const add = (change) => fs.appendFileSync("${bin}/reviews", JSON.stringify({ id: Math.random(), state: "COMMENTED", body, commit_id: commitID, user: { login: "me" }, html_url: "LINK", ...change }) + "\\n");
${change ? `add(${JSON.stringify(change)});` : ""}
${then}
console.log(JSON.stringify({ status: "SUCCESS", response: "Done" }));`);
    return run("--post", file("report.md"));
  };
  const posted = { status: 0, out: "Posted as me: LINK" };
  assert.deepEqual(post(), posted);
  assert.deepEqual(post({}, "process.exit(1);"), posted, "it did post");
  assert.deepEqual(post(null), {
    status: 2,
    out: "NOT POSTED. Done",
  });
  for (const [change, then] of [
    [{ state: "APPROVED" }],
    [{ body: "Codex reviewed f00" }],
    [{ commit_id: "bad" }],
    [{}, `add({ body: "Codex reviewed f00" });`],
    [{}, `fs.writeFileSync("${bin}/threads", '{"id":"T","isResolved":true}');`],
  ]) {
    const { status, out } = post(change, then);
    assert.equal(status, 2);
    assert.match(out, /^CHECK THE PULL REQUEST\..*LINK/);
  }
  // A thread that someone else opens meanwhile is fine. An older review that changes, or
  // a GitHub that can't be read, isn't.
  const thread = '{"id":"U","isResolved":false}';
  assert.deepEqual(
    post({}, `fs.appendFileSync("${bin}/threads", '\\n${thread}');`),
    posted,
  );
  for (const then of [
    `fs.writeFileSync("${bin}/reviews", "");`,
    `fs.rmSync("${bin}/reviews");`,
  ])
    assert.match(post(null, then).out, /^CHECK THE PULL REQUEST\./);
  writeFileSync(file("report.md"), "Codex reviewed f00");
  assert.match(run("--post", file("report.md")).out, /isn't a finished report/);
});
