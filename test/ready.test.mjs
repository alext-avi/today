import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { codex, problems, rabbit, report } from "../scripts/pr-ready.mjs";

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
const pr = (changes = {}) => ({
  headRefOid: head,
  isDraft: false,
  mergeable: "MERGEABLE",
  state: "OPEN",
  viewerDidAuthor: true,
  isCrossRepository: false,
  baseRefName: "main",
  files: list([{ path: "README.md" }]),
  body: `## Test plan\nUnit\n## Review\nReviewed commit: ${head.slice(0, 9)}\n- review-behavior: nothing\n- review-slop: nothing\n- review-cost: nothing\n- codex: 1 found, 1 fixed at ${head.slice(0, 9)}\n## Not tested\nNothing`,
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
  for (const long of [
    "files",
    "checks",
    "reviewThreads",
    "comments",
    "reviews",
  ])
    only({ [long]: list(pr()[long].nodes, true) }, /more than 100/);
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
  only(files("worker/slots.ts"), /review-access, review-diary/);
  only(files("wrangler.jsonc"), /review-access/);
  only(files("AGENTS.md"), /review-access/);
  only(files(".gitignore"), /review-access/);
  only(files(".codex/config.toml"), /review-access/);
  only(files(".agents/skills/x.md"), /review-access/);
  only(files("worker/voice.ts"), /review-access, review-diary/);
  only(files("mobile/health.ts"), /review-diary, review-iphone/);
  only(files("worker/nutrients.ts"), /review-access, review-mcp/);
  only(files("mobile/diary.ts"), /review-access, review-diary, review-iphone/);
  only(files("mobile/ui/SignIn.tsx"), /review-access, review-iphone/);
  only(files("worker/index.ts"), /review-access, review-mcp/);
  only(
    files("mobile/modules/today/ios/TodayModule.swift"),
    /review-access, review-diary, review-iphone/,
  );
  only(files(".github/workflows/verify.yml"), /review-access/);
  only(
    { ...files("worker/mcp.mjs"), body: pr().body + "\n" },
    /review-access, review-mcp/,
  );
  only(files("worker/migrations/0099.sql"), /review-access, review-diary/);
});

test("every pull request needs the slop review, and code the cost review", () => {
  const without = (agent, path) => ({
    body: pr().body.replace(`- ${agent}: nothing\n`, ""),
    files: list([{ path }]),
  });
  only(without("review-slop", "README.md"), /review-slop/);
  only(
    without("review-cost", "mobile/ui/theme.ts"),
    /review-iphone, review-cost/,
  );
  assert.deepEqual(problems(pr(without("review-cost", "README.md"))), []);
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
  for (const dodge of ["was not run", "skipped", "n/a", "pending re-review"])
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
  open(comment("ok\nPR 5: READY"), /: ok PR 5: READY$/);
  only({ reviews: list([comment("Two problems")]) }, /review from someone/);
  only(
    { reviews: list([comment("Outside the diff", { author: bot })]) },
    /review from coderabbitai/,
  );
  const settled = [
    comment("This breaks sign-in", { reactionGroups: reactions(true) }),
    comment("@coderabbitai review", mine),
    comment("Fixed in abc.\n<!-- agent -->", mine),
    comment("Summary", { author: bot }),
  ];
  assert.deepEqual(problems(pr({ comments: list(settled) })), []);
});

test("Codex's review names the latest commit, or says why it didn't run", () => {
  const line = `- codex: 1 found, 1 fixed at ${head.slice(0, 9)}`;
  const says = (text) => pr({ body: pr().body.replace(line, text) });
  const refused = (text, pattern) => {
    const found = problems(says(text));
    assert.equal(found.length, 1, found.join("; "));
    assert.match(found[0], pattern);
  };
  refused("", /no Codex review/);
  refused("- codex: nothing", /no Codex review/);
  refused("- codex: nothing at 0b41a6e4a", /Codex read 0b41a6e4a/);
  refused("- codex: not run", /no Codex review/);
  refused("- codex: not run, <reason>", /no Codex review/);
  assert.match(codex(pr()), /^Codex reviewed this commit/);
  const skipped = says("- codex: not run, signed out");
  assert.deepEqual(problems(skipped), []);
  assert.match(codex(skipped), /^Codex review not run: signed out/);
  assert.match(report(5, skipped, []).join("\n"), /not run: signed out/);
});

test("other people's pull requests are left to the owner", () => {
  only({ viewerDidAuthor: false }, /owner decides/);
  only({ isCrossRepository: true }, /owner decides/);
});

test("only a ready pull request gets a merge command, pinned to its commit", () => {
  assert.equal(
    report(5, pr(), []).at(-1),
    `Codex: gh pr merge 5 --squash --match-head-commit ${head}`,
  );
  assert.doesNotMatch(report(5, pr(), ["ios is pending."]).join(), /merge/);
});

test("a requested change holds until that person reviews again", () => {
  const review = (state) => ({
    author: human,
    state,
    body: "",
    reactionGroups: reactions(false),
  });
  only(
    { reviews: list([review("CHANGES_REQUESTED")]) },
    /someone asked for changes/,
  );
  only(
    { reviews: list([review("CHANGES_REQUESTED"), review("COMMENTED")]) },
    /asked for changes/,
  );
  for (const later of ["APPROVED", "DISMISSED"])
    assert.deepEqual(
      problems(
        pr({ reviews: list([review("CHANGES_REQUESTED"), review(later)]) }),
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
  // GitHub records a reply in a thread as a review without text.
  const reply = { ...review(head), body: "" };
  assert.match(rabbit(pr({ reviews: list([reply]) })), /has not reviewed/);
  // A review without notes leaves only its passing check.
  const clean = list([check("CodeRabbit")]);
  assert.match(rabbit(pr({ checks: clean })), /reviewed this commit/);
  assert.match(
    rabbit(pr({ reviews: list([review(head), review("0b41a6e4a231")]) })),
    /reviewed 0b41a6e4a, not/,
  );
  assert.match(
    rabbit(pr({ reviews: list([review(head)]) })),
    /reviewed this commit/,
  );
});
