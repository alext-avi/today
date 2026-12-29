import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { problems, rabbit } from "../scripts/pr-ready.mjs";

const head = "c903f352f600378d599326404f168b7b00e67bf5";
const check = (name, conclusion = "SUCCESS") => ({
  __typename: "CheckRun",
  name,
  conclusion,
});
const thumbs = (n) => [{ content: "THUMBS_UP", reactors: { totalCount: n } }];
const human = { __typename: "User", login: "someone" };
const bot = { __typename: "Bot", login: "coderabbitai" };
const list = (nodes, hasNextPage = false) => ({
  nodes,
  pageInfo: { hasNextPage },
});
const pr = (changes = {}) => ({
  headRefOid: head,
  isDraft: false,
  mergeable: "MERGEABLE",
  state: "OPEN",
  baseRefName: "main",
  files: list([{ path: "README.md" }]),
  body: `## Test plan\nUnit\n## Review\nReviewed commit: ${head.slice(0, 9)}\n- review-behavior: nothing\n## Not tested\nNothing`,
  checks: list([
    check("worker"),
    check("browser"),
    check("ios"),
    check("deploy", "SKIPPED"),
    check("CodeRabbit", "NEUTRAL"),
  ]),
  reviewThreads: list([{ isResolved: true, path: "a.ts" }]),
  comments: list([]),
  reviews: list([]),
  ...changes,
});
const only = (changes, pattern) => {
  const found = problems(pr(changes));
  assert.equal(found.length, 1, found.join("; "));
  assert.match(found[0], pattern);
};

test("a finished pull request is ready", () =>
  assert.deepEqual(problems(pr()), []));

test("each unfinished step holds it back", () => {
  only({ isDraft: true }, /draft/);
  only({ mergeable: "CONFLICTING" }, /conflict/);
  only({ mergeable: "UNKNOWN" }, /run this again/);
  only(
    { body: pr().body.replace(head.slice(0, 9), "0b41a6e4a") },
    /review covers 0b41a6e4a/,
  );
  only({ body: pr().body.replace(/Reviewed commit.*/, "") }, /Reviewed commit/);
  only({ body: pr().body.replace("## Not tested\nNothing", "") }, /Not tested/);
  only({ state: "MERGED" }, /merged/);
  only({ baseRefName: "feature/other" }, /feature\/other, not main/);
  assert.deepEqual(
    problems(pr({ body: pr().body.replace("Reviewed commit:", "**$&**") })),
    [],
  );
  only({ reviewThreads: list([{ isResolved: false, path: "a.ts" }]) }, /a\.ts/);
  only({ reviews: list([], true) }, /more than 100/);
});

test("checks must pass on this commit, not just be absent or skipped", () => {
  only(
    { checks: list([check("worker"), check("browser")]) },
    /ios has not run/,
  );
  only(
    {
      checks: list([
        check("worker"),
        check("browser"),
        check("ios", "SKIPPED"),
      ]),
    },
    /ios/,
  );
  only(
    { checks: list([check("worker"), check("browser"), check("ios", null)]) },
    /ios/,
  );
  only(
    { checks: list([...pr().checks.nodes, check("extra", "FAILURE")]) },
    /extra/,
  );
  const own = {
    __typename: "StatusContext",
    context: "Ready for Codex",
    state: "PENDING",
  };
  assert.deepEqual(
    problems(pr({ checks: list([...pr().checks.nodes, own]) })),
    [],
  );
});

test("one failed run counts even beside a passing run of the same name", () => {
  for (const twice of [
    [check("worker", "FAILURE"), check("worker")],
    [check("worker"), check("worker", "FAILURE")],
  ])
    only(
      { checks: list([...twice, check("browser"), check("ios")]) },
      /worker is failure/,
    );
});

test("the untouched template with a commit pasted in is not ready", () => {
  const template = readFileSync(
    new URL("../.github/pull_request_template.md", import.meta.url),
    "utf8",
  );
  const found = problems(
    pr({
      body: template.replace("Reviewed commit:", `Reviewed commit: ${head}`),
    }),
  ).join();
  for (const missing of [/Test plan/, /Not tested/, /review-behavior/])
    assert.match(found, missing);
});

test("the files changed decide which reviewers must have reported", () => {
  const files = (path) => ({ files: list([{ path }]) });
  only(files("mobile/App.tsx"), /review-iphone/);
  only(files("worker/slots.ts"), /review-access/);
  only(files("wrangler.jsonc"), /review-access/);
  only(files("AGENTS.md"), /review-access/);
  only(files("mobile/ui/SignIn.tsx"), /review-access, review-iphone/);
  only(files("worker/index.ts"), /review-access, review-mcp/);
  only(
    files("mobile/modules/today/ios/TodayModule.swift"),
    /review-diary, review-iphone/,
  );
  only(files(".github/workflows/verify.yml"), /review-access/);
  only(
    { ...files("worker/mcp.mjs"), body: pr().body + "\n" },
    /review-access, review-mcp/,
  );
  only(files("worker/migrations/0099.sql"), /review-access, review-diary/);
});

test("a reviewer's line needs a result", () => {
  const says = (line) => ({
    body: pr().body.replace("- review-behavior: nothing", line),
  });
  only(says("review-behavior was used"), /review-behavior/);
  only(says("- review-behavior: not run"), /review-behavior/);
  only(says("- review-behavior:"), /review-behavior/);
  only(says("- review-behavior: not run, no time"), /review-behavior/);
  assert.deepEqual(
    problems(pr(says("- **review-behavior**: nothing found"))),
    [],
  );
  assert.deepEqual(
    problems(pr(says("- `review-behavior`: 2 found, 2 fixed"))),
    [],
  );
  only({ body: pr().body.replace("Unit", "TODO") }, /Test plan/);
});

test("comments and reviews count as handled once they have a thumbs up", () => {
  const comment = (body, count = 0, author = human) => ({
    author,
    body,
    reactionGroups: thumbs(count),
  });
  only(
    { comments: list([comment("This breaks sign-in")]) },
    /comment from someone/,
  );
  only(
    { comments: list([comment("@coderabbitai is right, wait")]) },
    /comment from someone/,
  );
  only(
    {
      comments: list([comment("Leaked key", 0, { ...bot, login: "scanner" })]),
    },
    /scanner/,
  );
  only({ reviews: list([comment("Two problems")]) }, /review from someone/);
  only(
    { reviews: list([comment("Outside the diff: 3", 0, bot)]) },
    /review from coderabbitai/,
  );
  const handled = [
    comment("This breaks sign-in", 1),
    comment("@coderabbitai review"),
    comment("Fixed in abc.\n<!-- agent -->"),
    comment("Summary", 0, bot),
  ];
  assert.deepEqual(problems(pr({ comments: list(handled) })), []);
});

test("a requested change holds until that person reviews again", () => {
  const review = (state) => ({
    author: human,
    state,
    body: "",
    reactionGroups: thumbs(0),
  });
  only(
    { reviews: list([review("CHANGES_REQUESTED")]) },
    /someone asked for changes/,
  );
  only(
    { reviews: list([review("CHANGES_REQUESTED"), review("COMMENTED")]) },
    /asked for changes/,
  );
  assert.deepEqual(
    problems(
      pr({ reviews: list([review("CHANGES_REQUESTED"), review("APPROVED")]) }),
    ),
    [],
  );
});

test("CodeRabbit is reported by the commit it reviewed, never as a pass", () => {
  const review = (oid) => ({
    author: bot,
    state: "COMMENTED",
    body: "x",
    commit: { oid },
  });
  assert.match(rabbit(pr()), /has not reviewed/);
  assert.match(
    rabbit(pr({ reviews: list([review("0b41a6e4a231")]) })),
    /reviewed 0b41a6e4a, not/,
  );
  assert.match(
    rabbit(pr({ reviews: list([review(head)]) })),
    /reviewed this commit/,
  );
});
