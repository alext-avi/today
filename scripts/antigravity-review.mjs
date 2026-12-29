// Has Gemini, through the Antigravity command line, check a pull request's documents and,
// given its screenshots with made-up data, its screens. Prints the report.
//   node scripts/antigravity-review.mjs <number> [screenshot.png ...]
// The free plan has a small weekly quota, so run it once per pull request.
import { cpSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { checkout, main, start } from "./codex-review.mjs";

const model = "gemini-helium-medium";
// Its sandbox covers commands, not reading files. The agents have only the tool that reads
// files, and nothing in the home folder can be read.
export const options = (agent, prompt) => [
  ...["--print", prompt, "--agent", agent, "--model", model, "--sandbox"],
  ...["--settings", `{"permissions":{"deny":["read_file(${homedir()})"]}}`],
  ...["--output-format", "json", "--print-timeout", "15m"],
];

// The answer, without this computer's paths, because it becomes a public comment.
export function answer(output, folder) {
  const { status, response, error } = JSON.parse(output);
  if (status !== "SUCCESS" || !response?.trim())
    throw new Error(error || "Antigravity gave no answer.");
  return response
    .replaceAll(`file://${folder}/`, "")
    .replaceAll(`${folder}/`, "")
    .trim();
}

async function review(number, temp, stop) {
  const { pr, issues, folder, diff } = checkout(number, temp);
  // The agents of this checkout, not of the change under review.
  const agents = new URL("../.agents", import.meta.url);
  cpSync(agents, join(folder, ".agents"), { recursive: true });
  writeFileSync(join(folder, "change.diff"), diff());
  const images = process.argv.slice(3).map((path) => {
    const copy = join(folder, "screens", basename(path));
    cpSync(path, copy);
    return copy;
  });

  const request = `The repository is in ${folder}. The change is in ${folder}/change.diff. Read files by their full path.

# Pull request: ${pr.title}

${pr.body.split(/^## Review/m)[0].trim()}

${issues.map((issue) => `# Ticket ${issue.number}: ${issue.title}\n\n${issue.body}`).join("\n\n")}
`;
  const ask = async (agent, prompt) => {
    const stdio = ["ignore", "pipe", "inherit"];
    const child = start("agy", options(agent, prompt), stdio, stop);
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    await new Promise((done, fail) =>
      child.on("error", fail).on("close", done),
    );
    return answer(output, folder);
  };
  const parts = [`## Documents\n\n${await ask("review-docs", request)}`];
  if (images.length)
    parts.push(
      `## Screens\n\n${await ask("review-screens", `${request}\nThe screenshots:\n${images.join("\n")}`)}`,
    );
  return `Antigravity reviewed ${pr.headRefOid} with ${model}.\n\n${parts.join("\n\n")}\n\n<!-- antigravity -->`;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  await main(
    "Antigravity",
    "antigravity-review.mjs <number> [screenshot.png ...]",
    review,
  );
