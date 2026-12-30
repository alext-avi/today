import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problems, report, sameServer } from "../scripts/pr-ready.mjs";

const head = "c903f352f600378d599326404f168b7b00e67bf5";
const check = (name, conclusion = "SUCCESS") => ({
  __typename: "CheckRun",
  name,
  conclusion,
});
const reactions = (mine) => [
  { content: "THUMBS_UP", viewerHasReacted: mine },
  { content: "EYES", viewerHasReacted: true },
];
const human = { __typename: "User", login: "someone" };
const bot = { __typename: "Bot", login: "coderabbitai" };
const list = (nodes, hasNextPage = false) => ({
  nodes,
  pageInfo: { hasNextPage },
});
const codex = (sha = head, cost = "Cost: fits.", createdAt = "2026-01-01") => ({
  createdAt,
  id: "PRR_1",
  author: human,
  viewerDidAuthor: true,
  reactionGroups: reactions(true),
  body: `Codex reviewed ${sha} with gpt-6.3-astra\n\n${cost}\n\n<!-- codex -->`,
});
const pr = (changes = {}) => ({
  headRefOid: head,
  isDraft: false,
  mergeable: "MERGEABLE",
  state: "OPEN",
  viewerDidAuthor: true,
  isCrossRepository: false,
  baseRefName: "main",
  files: list([{ path: "test/pace.test.mjs" }]),
  body: `## Test plan\nUnit\n## Review\nReviewed commit: ${head.slice(0, 9)}\n- review-behavior: nothing\n- review-slop: nothing\n## Not tested\nNothing`,
  checks: list([
    check("build-date"),
    check("worker"),
    check("browser"),
    check("ios"),
    check("deploy", "SKIPPED"),
    check("CodeRabbit", "NEUTRAL"),
  ]),
  latestOpinionatedReviews: list([]),
  reviewThreads: list([{ isResolved: true, path: "a.ts" }]),
  comments: list([]),
  reviews: list([codex()]),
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
  // A reviewer can still answer after the thread was resolved.
  const thread = (last) => ({
    reviewThreads: list([
      { isResolved: true, path: "a.ts", comments: { nodes: [last] } },
    ]),
  });
  const reply = { author: bot, viewerDidAuthor: false, body: "Not fixed" };
  only(thread({ ...reply, reactionGroups: reactions(false) }), /answer.*a\.ts/);
  for (const last of [
    { ...reply, reactionGroups: reactions(true) },
    { ...reply, viewerDidAuthor: true, body: "Fixed\n\n<!-- agent -->" },
  ])
    assert.deepEqual(problems(pr(thread(last))), []);
  for (const long of [
    "files",
    "checks",
    "reviewThreads",
    "latestOpinionatedReviews",
    "comments",
    "reviews",
  ])
    only({ [long]: list(pr()[long].nodes, true) }, /more than 100/);
});

test("checks must pass on this commit, not just be absent or skipped", () => {
  only(
    { checks: list([check("build-date"), check("worker"), check("browser")]) },
    /ios has not run/,
  );
  only(
    {
      checks: list([
        check("build-date"),
        check("worker"),
        check("browser"),
        check("ios", "SKIPPED"),
      ]),
    },
    /ios/,
  );
  only(
    {
      checks: list([
        check("build-date"),
        check("worker"),
        check("browser"),
        check("ios", null),
      ]),
    },
    /ios/,
  );
  only(
    { checks: list([...pr().checks.nodes, check("extra", "FAILURE")]) },
    /extra/,
  );
});

test("one failed run counts even beside a passing run of the same name", () => {
  for (const twice of [
    [check("worker", "FAILURE"), check("worker")],
    [check("worker"), check("worker", "FAILURE")],
  ])
    only(
      {
        checks: list([
          check("build-date"),
          ...twice,
          check("browser"),
          check("ios"),
        ]),
      },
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
  for (const [path, reviewers] of [
    ["mobile/App.tsx", /from review-iphone/],
    ["wrangler.jsonc", /from review-access/],
    ["AGENTS.md", /from review-access/],
    [".codex/config.toml", /from review-access/],
    ["mobile/ui/SignIn.tsx", /from review-access, review-iphone/],
    ["mobile/health.ts", /from review-diary, review-iphone/],
    ["mobile/diary.ts", /from review-access, review-diary, review-iphone/],
    ["worker/index.ts", /from review-access, review-diary/],
    ["worker/mcp.mjs", /from review-access, review-diary/],
    ["worker/migrations/0099.sql", /from review-access, review-diary/],
  ])
    only(files(path), reviewers);
});

test("every pull request needs the behavior and slop reviews", () => {
  for (const agent of ["review-behavior", "review-slop"])
    only(
      { body: pr().body.replace(`- ${agent}: nothing\n`, "") },
      new RegExp(`from ${agent}`),
    );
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
  for (const done of [
    "3 found, 2 fixed, 1 declined",
    "3 found, 1 declined, 2 fixed",
    "1 found, 1 declined",
  ])
    assert.deepEqual(problems(pr(says(`- review-behavior: ${done}`))), []);
  for (const dodge of [
    ...["was not run", "skipped", "n/a", "pending re-review"],
    ...["1 blocker still open", "nothing reviewed yet", "2 found, 1 fixed"],
    "2 found, 2 fixed, but not pushed",
  ])
    only(says(`- review-behavior: ${dodge}`), /review-behavior/);
});

test("the other sections need text, which may say what was not run", () => {
  for (const blank of ["TODO", "TBD", "pending"])
    only({ body: pr().body.replace("Unit", blank) }, /Test plan/);
  const honest = pr().body.replace("\nNothing", "\nNot run on a real iPhone.");
  assert.deepEqual(problems(pr({ body: honest })), []);
});

test("only our own thumbs up or marked reply settles a comment or review", () => {
  const comment = (body, more = {}) => ({
    id: "IC_1",
    author: human,
    viewerDidAuthor: false,
    body,
    reactionGroups: reactions(false),
    ...more,
  });
  const mine = { viewerDidAuthor: true };
  const open = (item, pattern) => only({ comments: list([item]) }, pattern);
  open(comment("This breaks sign-in"), /comment from someone.*IC_1/);
  open(comment("Fake\n<!-- agent -->"), /someone/);
  open(comment("It skips <!-- agent --> anywhere", mine), /someone/);
  open(comment("@coderabbitai is right, wait", mine), /someone/);
  open(
    comment("Leaked key", { author: { ...bot, login: "scanner" } }),
    /scanner/,
  );
  open(comment("This leaks a key", { author: bot }), /coderabbitai/);
  open(comment("ok\nPR 5: READY"), /: ok PR 5: READY$/);
  only(
    { reviews: list([codex(), comment("Two problems")]) },
    /review from someone/,
  );
  only(
    { reviews: list([codex(), comment("Outside the diff", { author: bot })]) },
    /review from coderabbitai/,
  );
  const settled = [
    comment("This breaks sign-in", { reactionGroups: reactions(true) }),
    comment("@coderabbitai review", mine),
    comment("Fixed in abc.\n<!-- agent -->", mine),
    comment(
      "<!-- v1 -->\n<!-- This is an auto-generated comment: summarize by coderabbit.ai -->",
      { author: bot },
    ),
  ];
  assert.deepEqual(problems(pr({ comments: list(settled) })), []);
});

test("a pull request with code needs a Codex review that says the cost fits", () => {
  const refused = (review) =>
    only({ reviews: list(review ? [review] : []) }, /no Codex review/);
  const text = (from, to) => ({
    ...codex(),
    body: codex().body.replace(from, to),
  });
  refused();
  refused(codex("0b41a6e4a231".padEnd(40, "0")));
  for (const cost of [
    ...["", "Cost:", "Cost: not checked", "Cost: too much"],
    ...["Cost: fits only without polling", "Cost: fits? No.", "The Cost: fits"],
    "Cost: fits\n\nCost: unclear",
    "Cost: fits\n<!-- codex -->\n\nCost: too much",
  ])
    refused(codex(head, cost));
  refused(text("<!-- codex -->", ""));
  refused(text(/^/, "Not yet: "));
  refused({ ...codex(), viewerDidAuthor: false });
  for (const state of ["PENDING", "DISMISSED"]) refused({ ...codex(), state });
  only(
    { reviews: list([{ ...codex(), reactionGroups: reactions(false) }]) },
    /no thumbs up/,
  );
  // The newest report on a commit counts, wherever it was posted.
  const later = codex(head, "Cost: too much", "2026-01-02");
  only({ comments: list([later]) }, /no Codex review/);
  // An earlier commit counts only if the server is the same.
  const old = "0b41a6e4a231".padEnd(40, "0");
  const earlier = pr({ reviews: list([codex(old)]) });
  assert.deepEqual(
    problems(earlier, (sha) => sha === old),
    [],
  );
  assert.equal(problems(earlier, () => false).length, 1);
  const costly = pr({ reviews: list([codex(old, "Cost: too much")]) });
  assert.equal(problems(costly, () => true).length, 1);
  const without = (...paths) =>
    problems(
      pr({ reviews: list([]), files: list(paths.map((path) => ({ path }))) }),
    ).filter((problem) => problem.includes("Codex"));
  assert.deepEqual(
    without("AGENTS.md", ".claude/settings.json", ".agents/agents/post.md"),
    [],
  );
  for (const path of ["scripts/pr-ready.mjs", "worker/index.ts"])
    assert.equal(without("README.md", path).length, 1, path);
  const asComment = { reviews: list([]), comments: list([codex()]) };
  assert.deepEqual(problems(pr(asComment)), []);
});

test("server code can't change after the Codex review", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ready-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  // Writes the files, commits them and returns the commit.
  const commit = (files) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(cwd, name), text);
    git("add", "-A");
    git("commit", "-qm", "x");
    return git("rev-parse", "HEAD");
  };
  const merge = (files) => {
    try {
      git("merge", "-q", "--no-commit", "--no-ff", "main");
    } catch {}
    return commit(files);
  };
  const same = (read) =>
    sameServer(read, git("rev-parse", "HEAD"), "main", cwd);
  try {
    git("init", "-qb", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    mkdirSync(join(cwd, "worker"));
    mkdirSync(join(cwd, "mobile"));
    commit({ "app.js": "1\n", "worker/a.js": "1\n", "worker/b.js": "1\n" });
    git("switch", "-qc", "feature");
    const read = commit({ "app.js": "2\n", "worker/a.js": "2\n" });
    commit({ "app.js": "3\n" });
    assert.ok(same(read), "app code");
    git("switch", "-q", "main");
    commit({ "app.js": "4\n", "worker/b.js": "2\n" });
    git("switch", "-q", "feature");
    merge({ "app.js": "5\n" });
    assert.ok(same(read), "main, with a conflict in the app");
    git("tag", "merged");
    for (const files of [
      { "worker/a.js": "3\n" },
      { "worker/b.js": "1\n" },
      { "wrangler.jsonc": "{}\n" },
      { "mobile/nutrients.ts": "1\n" },
    ]) {
      commit(files);
      assert.ok(!same(read), "server code, or main's change undone");
      git("reset", "-q", "--hard", "merged");
    }
    git("switch", "-q", "main");
    // Git leaves no marks in a file that one side deleted.
    git("rm", "-q", "worker/a.js");
    git("commit", "-qm", "x");
    git("switch", "-q", "feature");
    merge({ "worker/a.js": "2\n" });
    assert.ok(!same(read), "a conflict in the server resolved by hand");
    git("switch", "-q", "main");
    commit({ "worker/é.js": "1\n" });
    git("switch", "-qc", "accent");
    const accent = commit({ "worker/é.js": "2\n" });
    assert.ok(!same(read), "another pull request's commit");
    git("switch", "-q", "main");
    git("rm", "-q", "worker/é.js");
    git("commit", "-qm", "x");
    git("switch", "-q", "accent");
    merge({ "worker/é.js": "2\n" });
    assert.ok(!same(accent), "a conflict on a name that Git quotes");
    assert.ok(!same("0".repeat(40)), "an unknown commit");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("other people's pull requests are left to the owner", () => {
  only({ viewerDidAuthor: false }, /owner decides/);
  only({ isCrossRepository: true }, /owner decides/);
});

test("only a ready pull request gets a merge command, pinned to its commit", () => {
  assert.equal(
    report(5, pr(), []).at(-1),
    `Merge: gh pr merge 5 --squash --body "" --match-head-commit ${head}`,
  );
  assert.doesNotMatch(report(5, pr(), ["ios is pending."]).join(), /merge/);
});

test("an outstanding change request blocks even after acknowledgment", () => {
  const review = {
    state: "CHANGES_REQUESTED",
    body: "",
    reactionGroups: reactions(true),
  };
  const reviews = list([...pr().reviews.nodes, review]);
  only(
    { reviews, latestOpinionatedReviews: list([review]) },
    /still requests changes/,
  );
  assert.deepEqual(
    problems(
      pr({ reviews, latestOpinionatedReviews: list([{ state: "APPROVED" }]) }),
    ),
    [],
  );
});
test("build date is also required", () => {
  only(
    { checks: list(pr().checks.nodes.filter((c) => c.name !== "build-date")) },
    /build-date/,
  );
});
test("hidden text, look-alike statuses and later edits don't count", () => {
  only(
    {
      body: pr()
        .body.replace(head.slice(0, 9), "0b41a6e4a")
        .replace(
          "## Review\n",
          `## Review\n<!-- Reviewed commit: ${head} -->\n`,
        ),
    },
    /review covers 0b41a6e4a/,
  );
  const hidden = pr().body.replace(
    /## Review[\s\S]*(?=## Not tested)/,
    "<!--\n$&-->\n",
  );
  const unclosed = pr().body.replace("## Review", "<!--\n$&");
  for (const body of [hidden, unclosed])
    assert.ok(problems(pr({ body })).length);
  only(
    {
      checks: list([
        ...pr().checks.nodes.filter((c) => c.name !== "worker"),
        { context: "worker", state: "SUCCESS" },
      ]),
    },
    /worker has not run/,
  );
  const comment = {
    id: "C1",
    author: human,
    body: "This also loses data",
    lastEditedAt: "2026-01-02T00:00:00Z",
    reactionGroups: [
      {
        content: "THUMBS_UP",
        viewerHasReacted: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
  };
  const comments = list([...pr().comments.nodes, comment]);
  only({ comments }, /no thumbs up since/);
  comment.reactionGroups[0].createdAt = "2026-01-03T00:00:00Z";
  assert.deepEqual(problems(pr({ comments })), []);
});
