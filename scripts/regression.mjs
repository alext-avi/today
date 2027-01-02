// Checks the app on the real test iPhone, and on an Android emulator once the app runs there.
//   npm run regression -- [--platform ios|android|all] [--suite smoke,diary] [--installed]
// Without --suite, the files changed since origin/main choose. docs/regression.md has the rest.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cases as all } from "./phone/cases.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const suites = [...new Set(Object.values(all).flatMap((c) => c.suites))];
// Seconds one case may take before it fails. Its clean-up comes after that.
const limit = 180;

// Any change to the app runs the smoke suite, and these add their own.
const areas = [
  [/^mobile\/(App\.tsx|diary\.ts)$/, ["diary", "targets", "lifecycle"]],
  [/^mobile\/(portion\.ts|ui\/FoodForm)/, ["diary"]],
  [/^mobile\/ui\/MealSlots/, ["diary"]],
  [/^mobile\/(nutrients|activity)\.ts$/, ["diary", "targets", "widgets"]],
  [/^mobile\/ui\/(Targets|Metric|ActivityChoice)/, ["targets"]],
  [/^mobile\/targets\/widget\//, ["widgets"]],
  [/^mobile\/targets\/watch\/_shared\//, ["siri"]],
  [/^mobile\/(health\.ts|modules\/today\/)/, ["health", "widgets", "siri"]],
  [/^mobile\/(App\.tsx|ui\/)/, ["accessibility"]],
  [/^scripts\/(regression\.mjs|phone\.sh|phone\/)/, suites],
];
// The phone talks to the live server, so a change to worker/ isn't on it yet.
export function suitesFor(files) {
  const shipped = files.filter(
    (f) =>
      /^(mobile\/|scripts\/(regression\.mjs|phone\.sh|phone\/))/.test(f) &&
      !/^mobile\/(e2e|\.maestro)\/|\.md$/.test(f),
  );
  const chosen = new Set(shipped.length ? ["smoke"] : []);
  for (const file of shipped)
    for (const [path, names] of areas)
      if (path.test(file)) names.forEach((name) => chosen.add(name));
  return suites.filter((name) => chosen.has(name));
}
export const casesIn = (names, cases = all) =>
  Object.keys(cases).filter((id) =>
    cases[id].suites.some((suite) => names.includes(suite)),
  );

// The text for phone.sh. `number` makes the names of this run's meals its own.
export const script = (ids, number, cases = all) =>
  ids
    .map((id, i) =>
      [`case ${id}`, `set test = Test ${number + i}`, cases[id].steps].join(
        "\n",
      ),
    )
    .join("\n");

// What the lines marked @@ say about each case. A failed step is given as it is written
// in cases.mjs, never with what the phone showed.
export function outcomes(log) {
  const found = new Map();
  let now;
  for (const line of log.split(/\r?\n/)) {
    const [, word, rest = ""] = line.match(/^@@ (\w+) ?(.*)$/) ?? [];
    const ended = line.match(
      /^Test Case .* (passed|failed|skipped) \(([\d.]+) seconds\)/,
    );
    if (word === "case")
      found.set(rest, (now = { status: "interrupted", times: {}, keeps: {} }));
    else if (!now) continue;
    else if (word === "step" && !now.cleanup) now.step = rest;
    else if (word === "passed") now.reached = "passed";
    else if (word === "skipped") now.reached = "skipped";
    else if (word === "changes") now.clean = false;
    else if (word === "cleanup") now.cleanup = true;
    else if (word === "clean") now.clean = true;
    else if (word === "keep") {
      const [name, value] = rest.split(" = ");
      now.keeps[name] = value;
    } else if (word === "time") {
      const [, ms, name] = rest.match(/^(\d+) (.*)$/);
      now.times[name] = +ms / 1000;
    } else if (ended) {
      now.status = now.reached ?? "failed";
      now.seconds = Math.round(+ended[2]);
      now = undefined;
    }
  }
  return found;
}
// Steps that finish the clean-up of cases that never did theirs, such as after a power cut.
// One that hasn't had its turn yet stays as it is.
export function recovery(text, log) {
  const found = outcomes(log);
  return text
    .split(/^(?=case )/m)
    .filter(Boolean)
    .flatMap((part) => {
      const [title] = part.split("\n", 1);
      const id = title.slice("case ".length);
      const { clean, keeps } = found.get(id) ?? {};
      const waits = id.startsWith("recover-");
      if (clean === undefined && waits) return [part.trim()];
      if (clean !== false) return [];
      return [
        [
          waits ? title : "case recover-" + id,
          ...Object.entries(keeps).map(
            ([name, value]) => `set ${name} = ${value}`,
          ),
          "changes",
          "finally" + part.split(/^finally$/m)[1].trimEnd(),
        ].join("\n"),
      ];
    })
    .join("\n");
}

export function results(ids, log, cases = all) {
  const found = outcomes(log);
  return ids.map((id) => {
    const { status, step, seconds, times, clean } = found.get(id) ?? {
      status: "interrupted",
    };
    const reason = {
      failed: `at: ${step}`,
      skipped: `the phone doesn't have: ${step?.replace(/^need /, "")}`,
      interrupted: "the test didn't run to its end",
    }[status];
    return {
      id,
      title: cases[id].title,
      status,
      ...(reason && { reason }),
      ...(seconds !== undefined && { seconds }),
      ...(times && Object.keys(times).length && { times }),
      ...(clean === false && { left: true }),
    };
  });
}
export const unavailable = (ids, reason, status = "unavailable", cases = all) =>
  ids.map((id) => ({ id, title: cases[id].title, status, reason }));

// Leaves out the cases that would cut off a phone that isn't on a cable.
export function reachable(ids, wired, cases = all) {
  const away = wired ? [] : ids.filter((id) => cases[id].cable);
  return [
    ids.filter((id) => !away.includes(id)),
    unavailable(away, "the phone isn't on a cable", undefined, cases),
  ];
}

// 1: something is broken, or was left behind. 3: nothing is, but something didn't run.
export function exitCode(report) {
  const every = report.platforms.flatMap((p) => p.cases);
  if (
    every.some((c) => c.status === "failed" || c.left) ||
    report.platforms.some((p) => p.left)
  )
    return 1;
  return every.every((c) => ["passed", "skipped"].includes(c.status)) ? 0 : 3;
}
export function markdown(report) {
  const lines = [
    `Regression suite on ${report.commit.slice(0, 9)}${report.dirty ? " with local changes" : ""}: ${report.suites.join(", ") || "no suite needed"}`,
  ];
  for (const p of report.platforms) {
    lines.push(
      "",
      `**${p.device}**${p.app ? `, ${p.app}` : ""}`,
      ...(p.left
        ? ["", "An interrupted run left something on the phone. " + p.left]
        : []),
      "",
      "| Case | Result | Seconds |",
      "| --- | --- | --- |",
      ...p.cases.map((c) => {
        const times = Object.entries(c.times ?? {}).map(
          ([name, s]) => `${name}: ${s.toFixed(1)} s`,
        );
        const notes = [
          c.reason,
          ...times,
          c.left && "its clean-up didn't finish",
        ].filter(Boolean);
        return `| ${c.title} | ${[c.status, ...notes].join("; ").replaceAll("|", "\\|")} | ${c.seconds ?? ""} |`;
      }),
    );
  }
  return lines.join("\n");
}

// One phone, several worktrees. phone.py lets only one of them use it, and this.
const journal = join(tmpdir(), "today-regression.json");

// Runs under phone.py, which sets TODAY_PHONE and APPLE_TEAM_ID and keeps the phone's turn.
function phone(dir, asked, installed) {
  const { device, wired } = connected();
  const result = { device, cases: [] };
  const save = () =>
    writeFileSync(join(dir, "phone.json"), JSON.stringify(result));
  const [ids, away] = reachable(asked, wired);
  if (!ids.length) {
    result.cases = away;
    return save();
  }
  const say = (text) => console.log(text);
  if (!installed) {
    say("Building and installing the app.");
    const built = spawnSync("npm", ["run", "build:phone"], {
      cwd: join(root, "mobile"),
      stdio: "inherit",
      timeout: 40 * 60_000,
    });
    if (built.status !== 0) {
      result.cases = unavailable(asked, "the app didn't build or install");
      return save();
    }
  }
  let first = "";
  if (existsSync(journal)) {
    const old = JSON.parse(readFileSync(journal, "utf8"));
    const kept = existsSync(old.log);
    first = recovery(old.text, kept ? readFileSync(old.log, "utf8") : "");
    if (!kept) result.left = "Its log is gone, so look for meals named Test.";
  }
  const number = 10000 + Math.floor(Math.random() * 80000);
  const text = [first, script(ids, number)].filter(Boolean).join("\n");
  const name = dir.split("/").at(-1) + "-steps";
  const log = join(root, "mobile/artifacts/phone", name, "log.txt");
  writeFileSync(journal, JSON.stringify({ log, text }), { mode: 0o600 });
  say(`Running ${ids.length} cases on the phone.`);
  spawnSync("bash", [join(root, "scripts/phone.sh"), name], {
    input: text,
    stdio: ["pipe", "inherit", "inherit"],
    env: { ...process.env, STEPS_LIMIT: String(limit) },
    // Every case at its longest, its clean-up, and Xcode's own start and end.
    timeout: (ids.length * (limit + 60) + 300) * 1000,
  });
  const seen = existsSync(log) ? readFileSync(log, "utf8") : "";
  result.cases = [...results(ids, seen), ...away];
  const left = recovery(text, seen);
  if (first && recovery(first, seen))
    result.left ??= "Cleaning it up failed. Look at the phone.";
  if (!left) rmSync(journal, { force: true });
  save();
}

function connected() {
  const out = join(tmpdir(), `today-device-${process.pid}.json`);
  try {
    execFileSync(
      "xcrun",
      [
        ...["devicectl", "device", "info", "details", "--device"],
        ...[process.env.TODAY_PHONE, "--timeout", "60", "--json-output", out],
      ],
      { stdio: "ignore", timeout: 90_000 },
    );
    const {
      hardwareProperties: h,
      deviceProperties: d,
      connectionProperties: c,
    } = JSON.parse(readFileSync(out, "utf8")).result;
    return {
      device: `${h.marketingName} (physical), iOS ${d.osVersionNumber}`,
      wired: c.transportType === "wired",
    };
  } catch {
    return { device: "iPhone (physical)", wired: false };
  } finally {
    rmSync(out, { force: true });
  }
}

function iphone(ids, dir, installed) {
  const platform = {
    platform: "ios",
    device: "iPhone (physical)",
    app: installed
      ? "the app that was installed already, whatever its commit"
      : "the app built from this commit, on the live server",
  };
  const helper = join(homedir(), "ticket-runner/phone.py");
  const no = (reason) => ({ ...platform, cases: unavailable(ids, reason) });
  if (!existsSync(helper)) return no("this Mac has no test iPhone");
  const ran = spawnSync(
    "/usr/bin/python3",
    [
      ...[helper, process.execPath, fileURLToPath(import.meta.url)],
      ...["--on-phone", dir, "--case", ids.join()],
      ...(installed ? ["--installed"] : []),
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  process.stdout.write(ran.stdout);
  const why = ran.stdout.match(/^PHONE NOT AVAILABLE: (.*)\.$/m);
  if (why) return no(why[1]);
  const file = join(dir, "phone.json");
  if (!existsSync(file))
    return {
      ...platform,
      cases: unavailable(ids, "the run stopped early", "interrupted"),
    };
  return { ...platform, ...JSON.parse(readFileSync(file, "utf8")) };
}

// The app's own Android flow is one test, so every case that it covers shares its result.
export function android(ids, { scripts, emulator, run }, cases = all) {
  const covered = ids.filter((id) => cases[id].android);
  const why = !scripts["test:android"]
    ? "the Android app isn't on this branch"
    : !emulator
      ? "the Today_Preview emulator isn't running on this Mac"
      : "";
  const passed = covered.length && !why && run();
  return {
    platform: "android",
    device: "Android emulator",
    cases: ids.map((id) => {
      const reason =
        why || (cases[id].android ? "" : "not written for Android yet");
      if (reason) return unavailable([id], reason, undefined, cases)[0];
      return {
        id,
        title: cases[id].title,
        status: passed ? "passed" : "failed",
        ...(!passed && { reason: "see the output of npm run test:android" }),
      };
    }),
  };
}
function emulatorRuns() {
  const sdk =
    process.env.ANDROID_HOME ?? join(homedir(), "Library/Android/sdk");
  const name = spawnSync(
    join(sdk, "platform-tools/adb"),
    ["-s", "emulator-5580", "emu", "avd", "name"],
    { encoding: "utf8", timeout: 20_000 },
  );
  return /^Today_Preview\s/.test(name.stdout ?? "");
}

function main() {
  const { values } = parseArgs({
    options: {
      platform: { type: "string", default: "all" },
      suite: { type: "string" },
      case: { type: "string" },
      installed: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      "on-phone": { type: "string" },
    },
  });
  const named = (list, known, what) => {
    const names = list.split(",");
    const wrong = names.find((name) => !known.includes(name));
    if (wrong === undefined) return names;
    console.error(`No ${what} ${wrong}. Use ${known.join(", ")}.`);
    process.exit(2);
  };
  const picked = values.case && named(values.case, Object.keys(all), "case");
  if (values["on-phone"])
    return phone(values["on-phone"], picked, values.installed);
  const [platform] = named(
    values.platform,
    ["all", "ios", "android"],
    "platform",
  );
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const chosen = picked
    ? [...new Set(picked.flatMap((id) => all[id].suites))]
    : values.suite
      ? named(values.suite, suites, "suite")
      : suitesFor(
          git("diff", "--name-only", "origin/main").split("\n").filter(Boolean),
        );
  const ids = picked ?? casesIn(chosen);
  if (values.list || !ids.length)
    return console.log(
      ids.map((id) => `${id}: ${all[id].title}`).join("\n") ||
        "Nothing that changed is in the app, so no suite is needed.",
    );
  const dir = join(
    root,
    "mobile/artifacts/phone",
    "regression-" + new Date().toISOString().replace(/\W/g, "").slice(0, 15),
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const report = {
    commit: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
    started: new Date().toISOString(),
    suites: chosen,
    platforms: [],
  };
  if (platform !== "android")
    report.platforms.push(iphone(ids, dir, values.installed));
  if (platform !== "ios")
    report.platforms.push(
      android(ids, {
        scripts: JSON.parse(readFileSync(join(root, "mobile/package.json")))
          .scripts,
        emulator: emulatorRuns(),
        run: () =>
          0 ===
          spawnSync("npm", ["run", "test:android"], {
            cwd: join(root, "mobile"),
            stdio: "inherit",
            timeout: 15 * 60_000,
          }).status,
      }),
    );
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(dir, "report.md"), markdown(report) + "\n");
  console.log(`\n${markdown(report)}\n\nSaved in ${dir}`);
  process.exitCode = exitCode(report);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
