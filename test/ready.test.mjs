import assert from "node:assert/strict";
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
  body: `## Test plan\nx\n## Review\nReviewed commit: ${head.slice(0, 9)}\n## Not tested\nNothing`,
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
  only({ body: pr().body.replace("## Not tested", "") }, /Not tested/);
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
  only({ reviews: list([comment("Two problems")]) }, /review from someone/);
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
