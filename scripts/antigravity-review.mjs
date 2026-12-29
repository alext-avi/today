// Has Gemini, through the Antigravity command line, check a pull request's documents and,
// given its screenshots with made-up data, its screens. Prints the report. Once someone
// has read that, Antigravity posts it.
//   node scripts/antigravity-review.mjs <number> [screenshot.png ...] > report.md
//   node scripts/antigravity-review.mjs <number> --post report.md
// The free plan has a small weekly quota, so run it once per pull request.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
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

// Every tool except the one for reviews. A rule can't say "all but one", and a tool
// without a rule runs, so each one that Antigravity knows is named. That one can also
// approve or resolve a thread, so the script checks what changed on GitHub.
const post = "pull_request_review_write";
export function poster(
  folder = join(homedir(), ".gemini/antigravity-cli/mcp"),
) {
  const names = (path) => readdirSync(join(folder, path));
  if (!existsSync(join(folder, "github", `${post}.json`)))
    throw new Error("Antigravity isn't connected to GitHub.");
  const deny = [
    ...["read_file(*)", "write_file(*)", "command(*)", "read_url(*)"],
    ...names("").flatMap((server) =>
      server === "github"
        ? names(server)
            .filter((file) => file.endsWith(".json") && file !== `${post}.json`)
            .map((file) => `mcp(github/${basename(file, ".json")})`)
        : `mcp(${server}/*)`,
    ),
  ];
  return { allow: [`mcp(github/${post})`], deny };
}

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
  const lines = (text) => text.split("\n").filter(Boolean).map(JSON.parse);
  const pr = JSON.parse(gh(`repos/{owner}/{repo}/pulls/${number}`));
  if (pr.user.login !== gh("user", "--jq", ".login"))
    throw new Error("Someone else opened it, so the owner decides.");
  const [owner, repo] = pr.base.repo.full_name.split("/");
  const look = () => ({
    reviews: lines(
      gh(
        ...["--paginate", `repos/${owner}/${repo}/pulls/${number}/reviews`],
        ...["--jq", '.[] | select(.user.type != "Bot")'],
      ),
    ),
    threads: lines(
      gh(
        ...[
          "graphql",
          "--jq",
          ".data.repository.pullRequest.reviewThreads.nodes[]",
        ],
        ...[
          "-f",
          `query={repository(owner:"${owner}",name:"${repo}"){pullRequest(number:${number}){reviewThreads(last:100){nodes{id isResolved}}}}}`,
        ],
      ),
    ),
  });

  settle(temp);
  const before = look();
  const call = {
    owner,
    repo,
    pullNumber: Number(number),
    commitID: commit,
    body,
  };
  const said = await ask(
    ...[temp, stop, "post", JSON.stringify(call), poster()],
  ).catch((error) => error.message);
  // Whatever it says, or if it was stopped, GitHub shows what it did.
  process.exitCode = 2;
  let after;
  try {
    after = look();
  } catch {
    return "CHECK THE PULL REQUEST. It may have posted, but GitHub can't be read.";
  }
  const added = after.reviews.filter(
    ({ id }) => !before.reviews.some((review) => review.id === id),
  );
  const same = (then, now) =>
    then.id === now.id &&
    then.state === now.state &&
    then.body === now.body &&
    then.isResolved === now.isResolved;
  const kept = ["reviews", "threads"].every((kind) =>
    before[kind].every((then) => after[kind].some((now) => same(then, now))),
  );
  if (kept && !added.length) return `NOT POSTED. ${said}`;
  const [review] = added;
  if (
    !kept ||
    added.length > 1 ||
    review.state !== "COMMENTED" ||
    review.commit_id !== commit ||
    review.body.replaceAll("\r\n", "\n").trim() !== body
  )
    return `CHECK THE PULL REQUEST. ${kept ? "" : "An older review or thread changed. "}New: ${added.map((review) => review.html_url).join(" ") || "nothing"}`;
  process.exitCode = 0;
  return `Posted as ${review.user.login}: ${review.html_url}`;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  await main(
    "Antigravity",
    "antigravity-review.mjs <number> [screenshot.png ... | --post report.md]",
    process.argv[3] === "--post" ? publish : review,
  );
