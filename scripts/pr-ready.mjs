// Decides whether a pull request can go to Codex, and records the answer as the
// "Ready for Codex" status on its latest commit. A new commit starts without it.
//   node scripts/pr-ready.mjs <number>
import { execFileSync } from "node:child_process";

const label = "Ready for Codex";
const required = ["worker", "browser", "ios"];
const reviewers = {
  "review-behavior": [/./],
  "review-slop": [/./],
  "review-access": [
    /^(worker|scripts|\.github|\.claude|\.codex|\.agents|mobile\/modules|mobile\/targets)\//,
    /^mobile\/(diary\.ts|app\.json|package\.json|ui\/(\w*SignIn|Account))/,
    /^([^/]+\.(jsonc?|ya?ml)|AGENTS\.md|CLAUDE\.md|\.gitignore)$/,
  ],
  "review-diary": [
    /^worker\/(diary\.ts|slots\.ts|voice\.ts|migrations\/)/,
    /^mobile\/(diary\.ts|health\.ts|modules\/today\/ios\/TodayModule)/,
  ],
  "review-iphone": [/^mobile\//],
  "review-cost": [
    /^(worker|mobile|scripts|\.github)\//,
    /^[^/]+\.(jsonc?|ya?ml)$/,
  ],
  "review-mcp": [
    /^worker\/(mcp\.mjs|index\.ts|auth\.ts|diary\.ts|nutrients\.ts)/,
  ],
};
const empty = /^\W*(todo|tbd|pending)?\W*$/i;
// A reviewer's result starts with a count or "nothing".
const result = /^\W*(\d+ |nothing\b)/i;
// The text under a heading, without the template's comments.
const section = (body, heading) =>
  (body.split(/^## /m).find((part) => part.startsWith(heading)) ?? "")
    .slice(heading.length)
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
const short = (sha) => sha.slice(0, 9);
// Agents use the owner's account, so only that account settles anything.
const liked = (item) =>
  item.reactionGroups?.some(
    (g) => g.content === "THUMBS_UP" && g.viewerHasReacted,
  );
const isBot = (item) => item.author?.__typename === "Bot";
const name = (item) => item.author?.login ?? "a deleted account";

export function problems(pr) {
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
    if (!checks.some(([name]) => name === check))
      found.push(`${check} has not run on the latest commit.`);
  for (const [check, result] of checks) {
    if (check === label || check === "CodeRabbit" || result === "SUCCESS")
      continue;
    if (!required.includes(check) && ["SKIPPED", "NEUTRAL"].includes(result))
      continue;
    found.push(`${check} is ${result.toLowerCase()}.`);
  }

  const reviewed = pr.body.match(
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
      ) && !result.test(results.get(agent) ?? ""),
  );
  if (silent.length)
    found.push(
      `The "Review" section has no "- <reviewer>: <result>" line from ${silent.join(", ")}.`,
    );

  const codexLine = codexResult(pr);
  if (!codexLine)
    found.push(
      'The "Review" section has no Codex review: "- codex: <result> at <sha>" or "- codex: not run, <reason>".',
    );
  else if (codexLine.sha && !pr.headRefOid.startsWith(codexLine.sha))
    found.push(
      `Codex read ${short(codexLine.sha)}, but the latest commit is ${short(pr.headRefOid)}.`,
    );

  for (const thread of pr.reviewThreads.nodes)
    if (!thread.isResolved)
      found.push(`A review thread on ${thread.path} is open.`);
  for (const [kind, items] of [
    ["comment", pr.comments.nodes],
    ["review", pr.reviews.nodes],
  ])
    for (const item of items) {
      const ours =
        item.viewerDidAuthor &&
        /^@coderabbitai review\s*$|<!-- agent -->\s*$/.test(item.body);
      const summary =
        kind === "comment" &&
        isBot(item) &&
        name(item).startsWith("coderabbitai");
      if (item.body && !ours && !summary && !liked(item))
        found.push(
          `A ${kind} from ${name(item)} has no thumbs up yet (${item.id}): ${item.body
            .replace(/<[^>]*>/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60)}`,
        );
    }
  const verdicts = new Map();
  for (const review of pr.reviews.nodes)
    if (["CHANGES_REQUESTED", "APPROVED", "DISMISSED"].includes(review.state))
      verdicts.set(name(review), review.state);
  for (const [who, state] of verdicts)
    if (state === "CHANGES_REQUESTED") found.push(`${who} asked for changes.`);

  for (const list of [
    pr.checks,
    pr.files,
    pr.reviewThreads,
    pr.comments,
    pr.reviews,
  ])
    if (list.pageInfo?.hasNextPage)
      found.push(
        "It has more than 100 files, checks or comments, so the owner decides.",
      );
  return found;
}

// "- codex: 2 found, 2 fixed at <sha>" or "- codex: not run, <reason>".
function codexResult(pr) {
  const line = section(pr.body, "Review").match(
    /^\s*[-*]\s*[`*]*codex[`*]*:\s*(.*)$/im,
  )?.[1];
  const skipped = line?.match(/^not run,? +(\w.*)$/i)?.[1];
  if (skipped) return { skipped: skipped.trim() };
  const sha = line?.match(/\bat `?([0-9a-f]{7,40})`?\W*$/)?.[1];
  return sha && result.test(line) ? { sha } : undefined;
}
export function codex(pr) {
  const last = codexResult(pr);
  if (!last) return "Codex has not reviewed it";
  if (last.skipped) return `Codex review not run: ${last.skipped}`;
  return pr.headRefOid.startsWith(last.sha)
    ? "Codex reviewed this commit"
    : `Codex reviewed ${short(last.sha)}, not this commit`;
}

export function rabbit(pr) {
  // A review without notes leaves only a passing check on the commit.
  if (
    pr.checks.nodes.some(
      (c) =>
        (c.name ?? c.context) === "CodeRabbit" &&
        (c.conclusion ?? c.state) === "SUCCESS",
    )
  )
    return "CodeRabbit reviewed this commit";
  const last = pr.reviews.nodes
    .filter((r) => r.body && name(r).startsWith("coderabbitai"))
    .at(-1);
  if (!last) return "CodeRabbit has not reviewed it";
  return last.commit?.oid === pr.headRefOid
    ? "CodeRabbit reviewed this commit"
    : `CodeRabbit reviewed ${short(last.commit?.oid ?? "unknown")}, not this commit`;
}

export const report = (number, pr, found) => [
  `PR ${number} at ${short(pr.headRefOid)}: ${found.length ? "NOT READY" : "READY"}`,
  ...found.map((problem) => `- ${problem}`),
  `${rabbit(pr)}. ${codex(pr)}.`,
  ...(found.length
    ? []
    : [
        `Codex: gh pr merge ${number} --squash --match-head-commit ${pr.headRefOid}`,
      ]),
];

const page = "pageInfo{hasNextPage}";
const note =
  "id viewerDidAuthor author{__typename login} body reactionGroups{content viewerHasReacted}";
const query = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){
  headRefOid baseRefName state viewerDidAuthor isCrossRepository isDraft mergeable body
  files(first:100){${page} nodes{path}}
  commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){${page} nodes{__typename ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}}}}
  reviewThreads(first:100){${page} nodes{isResolved path}}
  comments(first:100){${page} nodes{${note}}}
  reviews(first:100){${page} nodes{${note} state commit{oid}}}}}}`;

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
  const found = problems(pr);
  const state = found.length ? "failure" : "success";
  const description = `${found.length ? `${found.length} left to do` : "Checked"}. ${rabbit(pr)}.`;
  gh(
    ...["api", `repos/{owner}/{repo}/statuses/${pr.headRefOid}`],
    ...[
      "-f",
      `state=${state}`,
      "-f",
      `context=${label}`,
      "-f",
      `description=${description}`,
    ],
  );
  console.log(report(number, pr, found).join("\n"));
  process.exit(found.length ? 1 : 0);
}
