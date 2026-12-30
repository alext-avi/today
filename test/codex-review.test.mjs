import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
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
  ])
    assert.ok(text.includes(part), part);
  for (const part of ["review-behavior", "A phone", "Small."])
    assert.ok(!text.includes(part), part);
  assert.ok(text.includes("Base: abc123\nAlready reviewed: nothing\n"));
  const again = brief({ title: "Goals", body }, [issue], "abc123", "def456");
  assert.ok(again.includes("Base: abc123\nAlready reviewed: def456"));
});

// Runs the script with stand-ins for gh, git and codex.
async function run({ codex, author = "me", fork = false, stop }) {
  const bin = mkdtempSync(join(tmpdir(), "codex-test-"));
  mkdirSync(join(bin, "skills"));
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
    // The clone's .agents is a link that leads out of it.
    git: `if [ "$1" = clone ]; then for to; do :; done; mkdir -p "$to"; ln -s "${bin}" "$to/.agents"; fi; echo base`,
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
  assert.ok(existsSync(join(bin, "skills")), "deletes only in the clone");
  return { code, out };
}

test("Codex gets its instructions from the script's checkout only", async () => {
  const file = new URL(
    "../.agents/skills/codex-review/SKILL.md",
    import.meta.url,
  );
  const [, about, skill] = readFileSync(file, "utf8").split(/^---\n/m);
  assert.match(about, /^name: codex-review\ndescription: .+\n$/);
  // pr-ready.mjs reads the verdict. The rest keeps a review safe and in scope.
  for (const part of [
    ...["Cost: fits", "Cost: too much", "Cost: unclear"],
    ...["`today`", "<already-reviewed>..HEAD ^<base>"],
  ])
    assert.ok(skill.includes(part), part);
  const { code, out } = await run({
    codex: 'cat > "$2"; ls -A "${2%/*}/today" >> "$2"',
  });
  assert.equal(code, 0);
  assert.ok(out.includes(`\n\n${skill.trim()}\n\nBase: base\n`));
  assert.doesNotMatch(out, /name: codex-review|^\.agents$/m);
});

test("only a finished run counts as a review", async () => {
  const good = await run({ codex: 'echo "Nothing. $SECRET." > "$2"' });
  assert.equal(good.code, 0);
  assert.match(
    good.out,
    /^Codex reviewed f00 with gpt-6\.3-astra\.\n\nNothing\. \.\n\n<!-- codex -->/,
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
