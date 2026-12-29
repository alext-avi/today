// Has Gemini, through the Antigravity command line, check a pull request's documents and,
// given its screenshots with made-up data, its screens. Prints the report.
//   node scripts/antigravity-review.mjs <number> [screenshot.png ...]
// The free plan has a small weekly quota, so run it once per pull request.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { checkout, main, start } from "./codex-review.mjs";

const model = "gemini-helium-medium";
// Its sandbox covers commands, not reading files. So the agents have only the tool that
// reads files, and these places are closed. The rest of the disk isn't.
const closed = [homedir(), "/System/Volumes/Data", "/private/tmp", "/tmp"];
export const options = (agent, prompt) => [
  ...["--print", prompt, "--agent", agent, "--model", model],
  ...["--mode", "auto", "--sandbox", "--settings"],
  JSON.stringify({
    permissions: { deny: closed.map((path) => `read_file(${path})`) },
  }),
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

async function review(number, temp, stop) {
  if (closed.some((path) => temp.startsWith(`${path}/`)))
    throw new Error("Set TMPDIR to a folder that Antigravity may read.");
  const { pr, issues, base, folder } = checkout(number, temp);
  // Antigravity starts in the folder above the clone, with this checkout's agents. The
  // change can't bring its own agents, hooks or settings.
  const agents = new URL("../.agents", import.meta.url);
  cpSync(agents, join(temp, ".agents"), { recursive: true });
  const diff = join(temp, "change.diff");
  execFileSync("git", [
    ...["-C", folder, "diff", `--output=${diff}`, `${base}...HEAD`],
  ]);
  const images = process.argv.slice(3).map((path, i) => {
    if (!existsSync(path)) throw new Error(`No screenshot ${basename(path)}.`);
    const copy = join(temp, "screens", `${i + 1}-${basename(path)}`);
    cpSync(path, copy);
    return copy;
  });

  const request = `The repository is in ${folder}. The change is in ${diff}. Read files by their full path.

# Pull request: ${pr.title}

${pr.body.split(/^## Review/m)[0].trim()}

${issues.map((issue) => `# Ticket ${issue.number}: ${issue.title}\n\n${issue.body}`).join("\n\n")}
`;
  const ask = async (agent, prompt) => {
    const where = { cwd: temp, stdio: ["ignore", "pipe", "inherit"] };
    const child = start("agy", options(agent, prompt), where, stop);
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    const code = await new Promise((done, fail) =>
      child.on("error", fail).on("close", done),
    );
    return answer(output, code, temp);
  };
  const parts = [`## Documents\n\n${await ask("review-docs", request)}`];
  if (images.length) {
    const prompt = `${request}\nThe screenshots:\n${images.join("\n")}`;
    // The first report has used quota already, so it's kept if this one fails.
    const screens = await ask("review-screens", prompt).catch((error) => {
      if (stop.signal.aborted) throw error;
      return `NOT RUN. ${error.message}`;
    });
    parts.push(`## Screens\n\n${screens}`);
  }
  return `Antigravity reviewed ${pr.headRefOid} with ${model}.\n\n${parts.join("\n\n")}\n\n<!-- antigravity -->`;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  await main(
    "Antigravity",
    "antigravity-review.mjs <number> [screenshot.png ...]",
    review,
  );
