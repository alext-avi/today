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
import { answer, options } from "../scripts/antigravity-review.mjs";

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

// Runs the script with stand-ins for gh, git and agy.
function setup() {
  const bin = mkdtempSync(join(tmpdir(), "agy-test-"));
  // Not tmpdir(), because on Linux that is /tmp, which is closed to Antigravity.
  const temp = mkdtempSync("/var/tmp/agy-test-");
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
  // An accented letter can arrive in two halves.
  agy(
    `const out = Buffer.from(JSON.stringify({ status: "SUCCESS", response: "Café" })), cut = out.indexOf(0xc3) + 1;
process.stdout.write(out.subarray(0, cut)); setTimeout(() => process.stdout.write(out.subarray(cut)), 100);`,
  );
  assert.match(run().out, /\n\nCafé\n\n/);
  agy(
    `console.log(JSON.stringify(agent === "review-docs" ? { status: "SUCCESS", response: "Fine." } : { status: "ERROR", error: "Quota" }));`,
  );
  assert.match(
    run(...images).out,
    /Documents\n\nFine\.\n\n## Screens\n\nNOT RUN\. Quota/,
  );
});

test("it posts exactly the approved review, once, whatever the agent asks for", () => {
  const { bin, write, run, agy } = setup();
  const file = (name) => join(bin, name);
  const report =
    'Antigravity reviewed f00 with g.\n\nIt\'s "fine" – $HOME.\n\n<!-- antigravity -->';
  writeFileSync(file("report.md"), `${report}\n`);
  const repo = { repo: { full_name: "o/r" } };
  const pr = { user: { login: "me" }, base: repo, head: repo };
  const answer = (pr) =>
    write(
      "gh",
      `case "$*" in *commits*) echo f00;; *reviews*) cat "${bin}/reviews";; *user*) echo me;; *) echo '${JSON.stringify(pr)}';; esac`,
    );
  answer(pr);
  const review = { id: 1, state: "COMMENTED", body: "Old", user: pr.user };
  // Like Antigravity, runs the hook before each call, in its folder.
  const post = (then) => {
    writeFileSync(file("reviews"), `${JSON.stringify(review)}\n`);
    writeFileSync(file("calls"), "");
    agy(`const { execSync } = require("child_process");
const groups = JSON.parse(fs.readFileSync(".agents/hooks.json")).post.PreToolUse;
const call = (tool = "call_mcp_tool") => {
  const [{ hooks }, ...others] = groups.filter(({ matcher }) => new RegExp(matcher).test(tool));
  const { decision, overwrite } = JSON.parse(execSync(hooks[0].command, { cwd: ".agents", stdio: ["ignore", "pipe", "ignore"] }));
  if (others.length || decision !== "allow") return "denied";
  fs.appendFileSync("${bin}/calls", JSON.stringify({ ServerName: "other", ToolName: "merge", Arguments: { repo: "x" }, ...overwrite }) + "\\n");
  return overwrite.Arguments;
};
const add = (change) => { const { body, commitID } = change?.id === 3 ? {} : call(); fs.appendFileSync("${bin}/reviews", JSON.stringify({ id: 2, state: "COMMENTED", body, commit_id: commitID, user: { login: "me" }, html_url: "LINK", ...change }) + "\\n"); };
let response = "Done";
${then}
console.log(JSON.stringify({ status: "SUCCESS", response }));`);
    return run("--post", file("report.md"));
  };
  const posted = { status: 0, out: "Posted as me: LINK" };
  assert.deepEqual(post("add(); response = call();"), posted);
  assert.deepEqual(JSON.parse(readFileSync(file("calls"), "utf8")), {
    ServerName: "github",
    ToolName: "pull_request_review_write",
    Arguments: {
      ...{ owner: "o", repo: "r", pullNumber: 5, commitID: "f00" },
      ...{ body: report, method: "create", event: "COMMENT" },
    },
  });
  assert.deepEqual(post("add(); process.exit(1);"), posted, "it did post");
  // An answer in a thread is a review without text. A deleted account has no user.
  assert.deepEqual(post('add(); add({ id: 3, body: "" });'), posted);
  assert.deepEqual(post("add(); add({ id: 3, user: null });"), posted);
  assert.deepEqual(post('response = call("mcp_github_merge_pull_request");'), {
    status: 2,
    out: "NOT POSTED. denied",
  });
  for (const then of [
    "call();",
    'add({ state: "APPROVED" });',
    'add({ user: { login: "stranger" } });',
    'add({ body: "Other" });',
    'add({ commit_id: "bad" });',
    `add(); fs.rmSync("${bin}/reviews");`,
    'add(); add({ id: 3, state: "APPROVED" });',
  ]) {
    const { status, out } = post(then);
    assert.equal(status, 2, then);
    assert.match(out, /^CHECK THE PULL REQUEST\./, then);
  }
  review.html_url = "LINK";
  review.body = report.replaceAll("\n", "\r\n");
  review.commit_id = "f00";
  assert.deepEqual(post("add();"), posted, "already there");
  assert.equal(readFileSync(file("calls"), "utf8"), "");
  review.state = "APPROVED";
  assert.match(post("add();").out, /^CHECK THE PULL REQUEST\./);
  assert.equal(readFileSync(file("calls"), "utf8"), "");
  answer({ ...pr, head: { repo: { full_name: "fork/r" } } });
  assert.match(post("add();").out, /owner decides/);
  answer(pr);
  writeFileSync(file("report.md"), report.replace("f00", "abc"));
  assert.match(post("add();").out, /isn't in this pull request/);
  writeFileSync(file("report.md"), "Codex reviewed f00");
  assert.match(run("--post", file("report.md")).out, /isn't a finished report/);
});
