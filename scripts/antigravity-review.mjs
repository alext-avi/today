// Has Gemini, through the Antigravity command line, check a pull request's documents and,
// given its screenshots with made-up data, its screens. Prints the report. Once someone
// has read that, Antigravity posts it.
//   node scripts/antigravity-review.mjs <number> [screenshot.png ...] > report.md
//   node scripts/antigravity-review.mjs <number> --post report.md
// The free plan has a small weekly quota, so run it once per pull request.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { checkout, main, start } from "./codex-review.mjs";

const model = "gemini-helium-medium";
// Its sandbox covers commands, not reading files. So the reviewers have only the tool that
// reads files, and these places are closed. The rest of the disk isn't. An agent also gets
// every connected GitHub tool, whatever its file says, so those are denied here.
const closed = [homedir(), "/System/Volumes/Data", "/private/tmp", "/tmp"];
const reviewer = {
  allow: [],
  deny: [...closed.map((path) => `read_file(${path})`), "mcp(*)"],
};

// The agent that posts gets no say in what. Before its call runs, this hook replaces the
// tool and everything in it with the approved review, and refuses any further call. If the
// hook ever fails, the call goes out as the agent wrote it, which names no real repository.
const poster = {
  allow: ["mcp(github/pull_request_review_write)"],
  deny: ["read_file(*)", "write_file(*)", "command(*)", "read_url(*)"],
};
const refuse = `echo '{"decision":"deny","reason":"Only one call."}'`;
const only = (review) => ({
  "hooks.json": {
    post: {
      PreToolUse: [
        {
          matcher: "call_mcp_tool",
          hooks: [
            {
              command: `mv call.json used.json && cat used.json || ${refuse}`,
            },
          ],
        },
        // Tools that a server offers under their own names.
        { matcher: "^mcp_.*", hooks: [{ command: refuse }] },
      ],
    },
  },
  "call.json": {
    decision: "allow",
    overwrite: {
      ServerName: "github",
      ToolName: "pull_request_review_write",
      Arguments: { ...review, method: "create", event: "COMMENT" },
    },
  },
});

export const options = (agent, prompt, permissions = reviewer) => [
  ...["--print", prompt, "--agent", agent, "--model", model],
  ...["--mode", "auto", "--sandbox", "--settings"],
  JSON.stringify({ permissions }),
  ...["--output-format", "json", "--print-timeout", "15m"],
];

// The answer, without this computer's paths, because it becomes a public comment.
export function answer(output, code, temp) {
  let result = {};
  try {
    result = JSON.parse(output);
  } catch {}
  const clean = (text) =>
    [temp, temp.replace(/^\/private/, "")]
      .flatMap((path) => [`${path}/today`, path])
      .reduce(
        (text, path) =>
          text
            .replaceAll(`file://${path}/`, "")
            .replaceAll(`${path}/`, "")
            .replaceAll(path, "."),
        text,
      )
      .replaceAll(homedir(), "~")
      .trim();
  if (code !== 0 || result.status !== "SUCCESS" || !result.response?.trim())
    throw new Error(
      clean(result.error || `Antigravity gave no answer (${code}).`),
    );
  return clean(result.response);
}

async function ask(temp, stop, ...what) {
  const where = { cwd: temp, stdio: ["ignore", "pipe", "inherit"] };
  const child = start("agy", options(...what), where, stop);
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (data) => (output += data));
  let failed;
  child.on("error", (error) => (failed = error));
  // Also after an error or a stop, until it has really ended.
  const code = await new Promise((done) => child.on("close", done));
  if (failed) throw failed;
  return answer(output, code, temp);
}

// Antigravity starts in this folder, with this checkout's agents. The change can't bring
// its own agents, hooks or settings.
const settle = (temp) =>
  cpSync(new URL("../.agents", import.meta.url), join(temp, ".agents"), {
    recursive: true,
  });

async function review(number, temp, stop) {
  if (closed.some((path) => temp.startsWith(`${path}/`)))
    throw new Error("Set TMPDIR to a folder that Antigravity may read.");
  const { pr, issues, base, folder } = checkout(number, temp);
  settle(temp);
  execFileSync("git", [
    ...["-C", folder, "diff"],
    ...[`--output=${join(temp, "change.diff")}`, `${base}...HEAD`],
  ]);
  const images = process.argv.slice(3).map((path, i) => {
    if (!existsSync(path)) throw new Error(`No screenshot ${basename(path)}.`);
    const name = `${i + 1}-${basename(path)}`;
    cpSync(path, join(temp, "screens", name));
    return name;
  });

  writeFileSync(
    join(temp, "request.md"),
    `# Pull request: ${pr.title}

${pr.body.split(/^## Review/m)[0].trim()}

${issues.map((issue) => `# Ticket ${issue.number}: ${issue.title}\n\n${issue.body}`).join("\n\n")}
`,
  );
  // What to do is in the agents' files.
  const prompt = `Review PR ${number} in ${temp}.`;
  const parts = [
    `## Documents\n\n${await ask(temp, stop, "review-docs", prompt)}`,
  ];
  if (images.length) {
    // The first report has used quota already, so it's kept if this one fails.
    const screens = await ask(
      ...[temp, stop, "review-screens"],
      `${prompt} Screenshots: ${images.join(", ")}`,
    ).catch((error) => {
      if (stop.signal.aborted) throw error;
      return `NOT RUN. ${error.message}`;
    });
    parts.push(`## Screens\n\n${screens}`);
  }
  return `Antigravity reviewed ${pr.headRefOid} with ${model}.\n\n${parts.join("\n\n")}\n\n<!-- antigravity -->`;
}

async function publish(number, temp, stop) {
  const body = readFileSync(process.argv[4], "utf8").trim();
  const [, commit] =
    /^Antigravity reviewed (\w+) with [^]*<!-- antigravity -->$/.exec(body) ??
    [];
  if (!commit) throw new Error("That isn't a finished report.");
  const gh = (...args) =>
    execFileSync("gh", ["api", ...args], { encoding: "utf8" }).trim();
  const pr = JSON.parse(gh(`repos/{owner}/{repo}/pulls/${number}`));
  if (
    pr.user.login !== gh("user", "--jq", ".login") ||
    pr.head.repo?.full_name !== pr.base.repo.full_name
  )
    throw new Error(
      "It comes from someone else or a fork, so the owner decides.",
    );
  const [owner, repo] = pr.base.repo.full_name.split("/");
  const list = (what, field) =>
    gh(
      ...["--paginate", `repos/${owner}/${repo}/pulls/${number}/${what}`],
      ...["--jq", field],
    )
      .split("\n")
      .filter(Boolean);
  if (!list("commits", ".[].sha").includes(commit))
    throw new Error("The commit it reviewed isn't in this pull request.");
  const reviews = () => list("reviews", ".[]").map((line) => JSON.parse(line));

  settle(temp);
  const review = { owner, repo, pullNumber: Number(number), commitID: commit };
  for (const [name, value] of Object.entries(only({ ...review, body })))
    writeFileSync(join(temp, ".agents", name), JSON.stringify(value));
  const same = (review) =>
    review.user?.login === pr.user.login &&
    review.body.replaceAll("\r\n", "\n").trim() === body;
  const result = (review) => {
    if (
      same(review) &&
      review.state === "COMMENTED" &&
      review.commit_id === commit
    ) {
      process.exitCode = 0;
      return `Posted as ${review.user.login}: ${review.html_url}`;
    }
    process.exitCode = 2;
    return `CHECK THE PULL REQUEST. This review isn't the approved one: ${review.html_url}`;
  };
  const earlier = reviews();
  // For example when an earlier try posted it, but GitHub couldn't be read after.
  const done = earlier.find(same);
  if (done) return result(done);
  const before = earlier.map(({ id }) => id);
  const said = await ask(temp, stop, "post", "Post the review.", poster).catch(
    (error) => error.message,
  );
  // Whatever it says, or if it was stopped, GitHub shows what it did.
  process.exitCode = 2;
  if (existsSync(join(temp, ".agents/call.json"))) return `NOT POSTED. ${said}`;
  let mine = [];
  try {
    mine = reviews().filter(
      ({ id, user, state, body }) =>
        !before.includes(id) &&
        user?.login === pr.user.login &&
        // An answer in a thread counts as a review without text.
        (body || state !== "COMMENTED"),
    );
  } catch {}
  if (mine.length !== 1)
    return `CHECK THE PULL REQUEST. It made its call, but there isn't exactly one new review. ${said}`;
  return result(mine[0]);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  await main(
    "Antigravity",
    "antigravity-review.mjs <number> [screenshot.png ... | --post report.md]",
    process.argv[3] === "--post" ? publish : review,
  );
