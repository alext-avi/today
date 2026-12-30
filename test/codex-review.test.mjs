import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brief, options } from "../scripts/codex-review.mjs";

test("Codex reviews read-only, without connected tools or saved rules", () => {
  const line = options("/tmp/today", "/tmp/report.md").join(" ");
  const flags = [
    ...["--ignore-user-config", "--ignore-rules", "--sandbox read-only"],
    ...['approval_policy="never"', 'web_search="disabled"'],
    ...["apps", "plugins", "remote_plugin", "hooks", "browser_use"].map(
      (feature) => `--disable ${feature} `,
    ),
    ...["--disable computer_use", "--model gpt-6.3-astra", 'effort="medium"'],
  ];
  for (const flag of flags) assert.ok(line.includes(flag), flag);
});

test("Codex gets the request and test plan, not earlier conclusions", () => {
  const body =
    "For #7. Adds a goal.\n## Approach\nSmall.\n## Test plan\nTry zero.\n## Review\n- review-behavior: nothing\n## Not tested\nA phone";
  const issue = { number: 7, title: "Need a goal", body: "Because." };
  const text = brief({ title: "Goals", body }, [issue], "abc123");
  for (const part of [
    "# Pull request: Goals",
    "Adds a goal",
    "Try zero",
    "# Ticket 7: Need a goal",
    "Because.",
    "Base: abc123",
  ])
    assert.ok(text.includes(part), part);
  for (const part of ["review-behavior", "A phone", "Small."])
    assert.ok(!text.includes(part), part);
  assert.ok(!text.includes("Already reviewed:"));
  const again = brief({ title: "Goals", body }, [issue], "abc123", "def456");
  assert.ok(again.includes("Base: abc123\nAlready reviewed: def456"));
});

// Runs the script with stand-ins for gh, git and codex.
async function run({ codex, author = "me", fork = false, stop }) {
  const bin = mkdtempSync(join(tmpdir(), "codex-test-"));
  const pr = {
    title: "T",
    body: "Too long for a pipe to hold. ".repeat(9000),
    headRefOid: "f00",
    author: { login: author },
    isCrossRepository: fork,
  };
  writeFileSync(join(bin, "pr.json"), JSON.stringify(pr));
  const tools = {
    gh: `case "$*" in *user*) echo me;; *) cat "${bin}/pr.json";; esac`,
    git: "echo base",
    codex: `while [ "$1" != --output-last-message ]; do shift; done; ${codex}`,
  };
  if (!codex) delete tools.codex;
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const path = new URL("../scripts/codex-review.mjs", import.meta.url).pathname;
  const temp = mkdtempSync(join(tmpdir(), "codex-test-"));
  const child = spawn(process.execPath, [path, "5"], {
    cwd: bin,
    env: { PATH: `${bin}:/bin:/usr/bin`, TMPDIR: temp, SECRET: "s3cret" },
  });
  let out = "";
  child.stdout.on("data", (data) => (out += data));
  if (stop) setTimeout(() => child.kill("SIGTERM"), 1000);
  const slow = setTimeout(() => child.kill("SIGKILL"), 10000);
  const code = await new Promise((done) => child.on("close", done));
  clearTimeout(slow);
  assert.deepEqual(readdirSync(temp), [], "leaves nothing behind");
  return { code, out };
}

test("the prompt starts with the skill from the script's checkout", async () => {
  const path = new URL(
    "../.agents/skills/codex-review/SKILL.md",
    import.meta.url,
  );
  const skill = readFileSync(path, "utf8").trim();
  assert.match(skill, /^---\nname: codex-review\ndescription: .+\n---/);
  for (const part of [
    "free plans",
    "Cost: fits",
    "Cost: too much",
    "Cost: unclear",
  ])
    assert.ok(skill.includes(part), part);
  const { code, out } = await run({ codex: 'cat > "$2"' });
  assert.equal(code, 0);
  assert.ok(out.includes(`\n\n${skill}\n\nBase: base`));
});

test("only a finished run counts as a review", async () => {
  const good = await run({
    codex: 'printf "Nothing. $SECRET.\\nCost: fits\\n" > "$2"',
  });
  assert.equal(good.code, 0);
  assert.match(
    good.out,
    /^Codex reviewed f00 with gpt-6\.3-astra\.\n\nNothing\. \.\nCost: fits\n\n<!-- codex -->/,
  );
  for (const bad of [
    { codex: "exit 1" },
    { codex: "true" },
    { codex: ': > "$2"' },
    { codex: null },
    { codex: 'echo half > "$2"; exit 1' },
    { codex: 'echo half > "$2"; kill -9 $$' },
    { codex: 'echo half > "$2"; exec sleep 20', stop: true },
    { codex: 'echo ok > "$2"', author: "stranger" },
    { codex: 'echo ok > "$2"', fork: true },
  ]) {
    const { code, out } = await run(bad);
    assert.equal(code, 2, bad.codex);
    assert.match(out, /^Codex review: NOT RUN/);
  }
});
