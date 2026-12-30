// Says whether a pull request is ready to merge, and what is left if not.
//   node scripts/pr-ready.mjs <number>
import { execFileSync } from "node:child_process";

// GitHub requires only these checks. Everything else here is this repository's own rule.
const required = ["build-date", "worker", "browser", "ios"];
const reviewers = {
  "review-behavior": [/./],
  "review-slop": [/./],
  "review-access": [
    /^(worker|scripts|\.github|\.claude|\.codex|\.agents|mobile\/modules|mobile\/targets)\//,
    /^mobile\/(diary\.ts|app\.json|package\.json|ui\/(\w*SignIn|Account))/,
    /^([^/]+\.(jsonc?|ya?ml)|AGENTS\.md|CLAUDE\.md|\.gitignore)$/,
  ],
  "review-diary": [
    /^worker\/(index|diary|slots|voice|nutrients|mcp|auth)\.|^worker\/migrations\//,
    /^mobile\/((diary|health|nutrients)\.ts|modules\/today\/ios\/TodayModule)/,
  ],
  "review-iphone": [/^mobile\//],
};
const empty = /^\W*(todo|tbd|pending)?\W*$/i;
// A reviewer's result is "nothing" or a count of findings that are all settled.
const settled = (text = "") => {
  const [, found, ...done] =
    text.match(
      /^\W*(\d+) found, (\d+) (?:fixed|declined)(?:, (\d+) (?:fixed|declined))?\W*$/i,
    ) ?? [];
  return (
    /^\W*nothing( found)?\W*$/i.test(text) ||
    (found !== undefined && +found === +done[0] + +(done[1] ?? 0))
  );
};
// The text under a heading, without comments, which nobody sees.
const section = (body, heading) =>
  (
    body
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .split(/^## /m)
      .find((part) => part.startsWith(heading)) ?? ""
  )
    .slice(heading.length)
    .trim();
const short = (sha) => sha.slice(0, 9);
// Agents use the owner's account, so only that account settles anything.
const liked = (item) =>
  item.reactionGroups?.some(
    (g) =>
      g.content === "THUMBS_UP" &&
      g.viewerHasReacted &&
      // An edit after the thumbs up can hold something new.
      !(item.lastEditedAt > g.createdAt),
  );
// Our own answer, or a request for CodeRabbit.
const ours = (item) =>
  item.viewerDidAuthor &&
  /^@coderabbitai review\s*$|<!-- agent -->\s*$/.test(item.body);
const isBot = (item) => item.author?.__typename === "Bot";
const name = (item) => item.author?.login ?? "a deleted account";

export function problems(pr, sameCode = () => false) {
  if (pr.state !== "OPEN") return [`It is already ${pr.state.toLowerCase()}.`];
  const found = [];
  if (pr.isCrossRepository || !pr.viewerDidAuthor)
    found.push("Someone else opened it, so the owner decides.");
  if (pr.baseRefName !== "main")
    found.push(`It merges into ${pr.baseRefName}, not main.`);
  if (pr.isDraft) found.push("It is still a draft.");
  if (pr.mergeable === "CONFLICTING") found.push("It has conflicts with main.");
  if (pr.mergeable === "UNKNOWN")
    found.push("GitHub is still checking for conflicts: run this again.");

  const checks = pr.checks.nodes.map((c) => [
    c.name ?? c.context,
    c.conclusion || c.state || "PENDING",
  ]);
  for (const check of required)
    // Only a job counts, not a commit status that has its name.
    if (!pr.checks.nodes.some((c) => c.name === check))
      found.push(`${check} has not run on the latest commit.`);
  for (const [check, result] of checks) {
    if (check === "CodeRabbit" || result === "SUCCESS") continue;
    if (!required.includes(check) && ["SKIPPED", "NEUTRAL"].includes(result))
      continue;
    found.push(`${check} is ${result.toLowerCase()}.`);
  }

  const reviewed = section(pr.body, "Review").match(
    /Reviewed commit:[\s*`]*([0-9a-f]{7,40})/,
  )?.[1];
  if (!reviewed)
    found.push('The description has no "Reviewed commit: <sha>" line.');
  else if (!pr.headRefOid.startsWith(reviewed))
    found.push(
      `The adversarial review covers ${short(reviewed)}, but the latest commit is ${short(pr.headRefOid)}.`,
    );
  for (const heading of ["Test plan", "Not tested"])
    if (empty.test(section(pr.body, heading)))
      found.push(`The "${heading}" section is missing or empty.`);
  const results = new Map(
    [
      ...section(pr.body, "Review").matchAll(
        /^\s*[-*]\s*[`*]*(review-\w+)[`*]*:(.*)$/gm,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  const silent = Object.keys(reviewers).filter(
    (agent) =>
      pr.files.nodes.some((file) =>
        reviewers[agent].some((path) => path.test(file.path)),
      ) && !settled(results.get(agent)),
  );
  if (silent.length)
    found.push(
      `The "Review" section has no "- <reviewer>: <n> found, <n> fixed, <n> declined" or "- <reviewer>: nothing" line from ${silent.join(", ")}.`,
    );

  if (!codexRead(pr, sameCode))
    found.push(
      `This repository's own rule, not GitHub's: there is no Codex review of ${short(pr.headRefOid)}, or of the same code before it took in main or changed tests, that says the cost fits.`,
    );

  if (
    pr.latestOpinionatedReviews.nodes.some(
      (r) => r.state === "CHANGES_REQUESTED",
    )
  )
    found.push("A reviewer still requests changes.");
  for (const thread of pr.reviewThreads.nodes) {
    const last = thread.comments?.nodes[0];
    if (!thread.isResolved)
      found.push(`A review thread on ${thread.path} is open.`);
    else if (last && !ours(last) && !liked(last))
      found.push(
        `The last answer in a resolved thread on ${thread.path} has no thumbs up (${last.id}).`,
      );
  }
  for (const [kind, items] of [
    ["comment", pr.comments.nodes],
    ["review", pr.reviews.nodes],
  ])
    for (const item of items) {
      const summary =
        kind === "comment" &&
        isBot(item) &&
        /^coderabbitai(\[bot\])?$/.test(name(item)) &&
        /^<!-- This is an auto-generated comment: (summarize|rate limited) /m.test(
          item.body,
        );
      if (item.body && !ours(item) && !summary && !liked(item))
        found.push(
          `A ${kind} from ${name(item)} has no thumbs up since its last edit (${item.id}): ${item.body
            .replace(/<[^>]*>/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60)}`,
        );
    }
  for (const list of [
    pr.checks,
    pr.files,
    pr.reviewThreads,
    pr.latestOpinionatedReviews,
    pr.comments,
    pr.reviews,
  ])
    if (list.pageInfo?.hasNextPage)
      found.push(
        "It has more than 100 files, checks or comments, so the owner decides.",
      );
  return found;
}

// The newest report of codex-review.mjs counts. Its last line is the verdict.
function codexRead(pr, sameCode) {
  const reads = /^Codex reviewed ([0-9a-f]{40}) with /;
  const body = [...pr.comments.nodes, ...pr.reviews.nodes]
    .filter(
      (item) =>
        item.viewerDidAuthor &&
        !["PENDING", "DISMISSED"].includes(item.state) &&
        reads.test(item.body),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .at(-1)?.body;
  if (!/\nCost: fits\.?\s*<!-- codex -->\s*$/.test(body)) return false;
  const [, commit] = reads.exec(body);
  return commit === pr.headRefOid || sameCode(commit);
}
// Whether a pull request only took in main or changed tests since `read`: its other files
// are what Git makes of `read` and main by itself. A conflict that someone resolved counts
// as a change, unless `read` had that version of main's file already, as when a pull
// request it was built on gets squashed.
export function sameCode(read, head, main = "origin/main", cwd = ".") {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  try {
    git("merge-base", "--is-ancestor", read, head);
    const base = git("merge-base", main, head);
    let merged;
    try {
      merged = git("merge-tree", "--write-tree", read, base);
    } catch (error) {
      // 1 is a conflict. The tree still comes first.
      if (error.status !== 1) throw error;
      merged = error.stdout;
    }
    const differs = (from) =>
      git(
        ...[
          "diff",
          "--name-only",
          "--no-renames",
          "-z",
          from,
          head,
          "--",
          ":/",
        ],
        ...[":(top,exclude)test/", ":(top,exclude)mobile/e2e/"],
      )
        .split("\0")
        .filter(Boolean);
    const changed = differs(read);
    return differs(merged.split("\n")[0]).every(
      (path) =>
        !changed.includes(path) &&
        git(
          ...["log", "-1", "-m", "--format=%H", read],
          `--find-object=${git("rev-parse", `${base}:${path}`)}`,
        ),
    );
  } catch {
    return false;
  }
}
export const report = (number, pr, found) => [
  `PR ${number} at ${short(pr.headRefOid)}: ${found.length ? "NOT READY" : "READY"}`,
  ...found.map((problem) => `- ${problem}`),
  ...(found.length
    ? []
    : [
        `Merge: gh pr merge ${number} --squash --body "" --match-head-commit ${pr.headRefOid}`,
      ]),
];

const page = "pageInfo{hasNextPage}";
const note =
  "id createdAt lastEditedAt viewerDidAuthor author{__typename login} body reactionGroups{content createdAt viewerHasReacted}";
const query = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){
  headRefOid baseRefName state viewerDidAuthor isCrossRepository isDraft mergeable body
  files(first:100){${page} nodes{path}}
  commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){${page} nodes{__typename ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}}}}
  latestOpinionatedReviews(first:100){${page} nodes{state}}
  reviewThreads(first:100){${page} nodes{isResolved path comments(last:1){nodes{${note}}}}}
  comments(first:100){${page} nodes{${note}}}
  reviews(first:100){${page} nodes{state ${note}}}}}}`;

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const number = process.argv[2];
  if (!/^\d+$/.test(number ?? "")) {
    console.error("Usage: node scripts/pr-ready.mjs <pull request number>");
    process.exit(2);
  }
  const gh = (...args) =>
    JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
  const fields = [
    "-F",
    "owner={owner}",
    "-F",
    "repo={repo}",
    "-F",
    `number=${number}`,
  ];
  const pr = gh("api", "graphql", "-f", `query=${query}`, ...fields).data
    .repository.pullRequest;
  if (pr.state !== "OPEN") {
    console.log(`PR ${number}: NOT READY. ${problems(pr)[0]}`);
    process.exit(1);
  }
  pr.checks = pr.commits.nodes[0].commit.statusCheckRollup?.contexts ?? {
    nodes: [],
  };
  execFileSync("git", ["fetch", "-q", "origin", "main", `pull/${number}/head`]);
  const found = problems(pr, (read) => sameCode(read, pr.headRefOid));
  console.log(report(number, pr, found).join("\n"));
  process.exit(found.length ? 1 : 0);
}
