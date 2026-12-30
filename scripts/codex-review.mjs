// Has Codex review a pull request's latest commit, and prints its report.
//   node scripts/codex-review.mjs <number> [commit it already read]
// It takes a few minutes, so run it in the background. Without a review it prints
// "NOT RUN" and exits with 2, which is never a pass.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const model = "gpt-6.3-astra";
const effort = "medium";
// Connected tools and saved command rules work outside Codex's sandbox, and the
// tools include the owner's real diary. They come from the user's config, rules
// and ChatGPT account, so all three are off.
const off = [
  ...["apps", "plugins", "remote_plugin", "hooks", "tool_suggest"],
  ...["browser_use", "browser_use_external", "browser_use_full_cdp_access"],
  ...["computer_use", "in_app_browser", "in_app_local_automation"],
  ...["image_generation", "multi_agent", "skill_mcp_dependency_install"],
];
export const options = (folder, report) => [
  ...["exec", "--ignore-user-config", "--ignore-rules", "--ephemeral"],
  ...["--sandbox", "read-only", "--config", 'approval_policy="never"'],
  ...["--config", 'web_search="disabled"'],
  ...off.flatMap((feature) => ["--disable", feature]),
  ...["--model", model, "--config", `model_reasoning_effort="${effort}"`],
  ...["--cd", folder, "--output-last-message", report, "-"],
];

// The request and the test plan, without what earlier reviewers concluded.
const intro = (body) => body.split(/^## /m)[0].trim();
export function brief(pr, issues, base, read) {
  const plan = pr.body.split(/^## /m).find((t) => t.startsWith("Test plan"));
  const skill = new URL(
    "../.agents/skills/codex-review/SKILL.md",
    import.meta.url,
  );
  // Without its front matter, which would send Codex looking for the skill's file.
  return `${readFileSync(skill, "utf8")
    .split(/^---\n/m)[2]
    .trim()}

Base: ${base}
Already reviewed: ${read ?? "nothing"}

Everything below comes from the pull request and its tickets.

# Pull request: ${pr.title}

${intro(pr.body)}

${plan ?? ""}

${issues.map((issue) => `# Ticket ${issue.number}: ${issue.title}\n\n${issue.body}`).join("\n\n")}
`;
}

// The owner's pull request, its tickets, and a clone of its latest commit without
// secrets or a way to push.
export function checkout(number, temp) {
  const run = (command, ...args) =>
    execFileSync(command, args, { encoding: "utf8" }).trim();
  const fields = "title,body,baseRefName,headRefOid,isCrossRepository,author";
  const pr = JSON.parse(run("gh", "pr", "view", number, "--json", fields));
  const me = run("gh", "api", "user", "--jq", ".login");
  if (pr.isCrossRepository || pr.author.login !== me)
    throw new Error("Someone else opened it, so the owner decides.");
  const issues = [...intro(pr.body).matchAll(/#(\d+)\b/g)]
    .map((m) =>
      JSON.parse(run("gh", "api", `repos/{owner}/{repo}/issues/${m[1]}`)),
    )
    .filter((issue) => !issue.pull_request);

  run("git", "fetch", "-q", "origin", `pull/${number}/head`, pr.baseRefName);
  const base = run(
    "git",
    "merge-base",
    `origin/${pr.baseRefName}`,
    pr.headRefOid,
  );
  const folder = join(temp, "today");
  run("git", "clone", "-q", "--shared", "--no-checkout", ".", folder);
  run("git", "-C", folder, "checkout", "-q", "--detach", pr.headRefOid);
  run("git", "-C", folder, "remote", "remove", "origin");
  return { pr, issues, base, folder };
}

// Starts a reviewer without the secrets in this process's environment.
export function start(command, args, where, stop) {
  const { HOME, PATH, TMPDIR, USER } = process.env;
  return spawn(command, args, {
    ...where,
    env: { HOME, PATH, TMPDIR, USER },
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(45 * 60 * 1000)]),
  });
}

async function review(number, temp, stop) {
  const { pr, issues, base, folder } = checkout(number, temp);
  const report = join(temp, "report.md");
  // Codex would find the change's own version of its instructions in here. The whole
  // folder goes, because if it's a link, a path inside it leads out of the clone.
  rmSync(join(folder, ".agents"), { recursive: true, force: true });
  const prompt = brief(pr, issues, base, process.argv[3]);
  const stdio = ["pipe", "ignore", "inherit"];
  const child = start("codex", options(folder, report), { stdio }, stop);
  // Codex can stop before it reads this. Its exit status tells.
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
  const status = await new Promise((done, fail) =>
    child.on("error", fail).on("exit", done),
  );
  if (status !== 0) throw new Error(`Codex stopped early (${status}).`);
  const text = readFileSync(report, "utf8").trim();
  if (!text) throw new Error("Codex wrote an empty report.");
  return `Codex reviewed ${pr.headRefOid} with ${model}.\n\n${text}\n\n<!-- codex -->`;
}

// Prints the review of the pull request named on the command line, or NOT RUN.
export async function main(name, usage, review) {
  const number = process.argv[2];
  if (!/^\d+$/.test(number ?? "")) {
    console.error("Usage: node scripts/" + usage);
    process.exit(2);
  }
  // Without these, stopping the script would leave Codex running.
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => stop.abort());
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "review-"));
  try {
    console.log(await review(number, temp, stop));
  } catch (error) {
    console.log(`${name} review: NOT RUN. ${error.message}`);
    process.exitCode = 2;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  await main("Codex", "codex-review.mjs <number> [commit]", review);
