// Checks the app on the real test iPhone. Android joins once its app is on main.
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
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cases as all } from "./phone/cases.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const suites = [...new Set(Object.values(all).flatMap((c) => c.suites))];
// Seconds one case may take before it fails. Its clean-up comes after that.
const limit = 180;

// Any change to the app runs the smoke suite, and these add their own.
export const areas = [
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

// The text for phone.sh. `number` makes the names of this run's meals its own. The day is
// for a clean-up that comes later.
export const script = (ids, number, day, cases = all) =>
  ids
    .map((id, i) =>
      [
        `case ${id}`,
        `set test = Test ${number + i}`,
        `set day = ${day}`,
        // Calories that differ for each run, for a list that doesn't show a meal's name.
        cases[id].steps.replaceAll("{kcal}", 100 + ((number + i) % 800)),
      ].join("\n"),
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
// One that hasn't had its turn yet stays as it is. Each keeps the number of its own run, so
// that two of the same case don't mix.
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
          waits ? title : `case recover-${id}-${keeps.test?.match(/\d+$/)}`,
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
function reachable(ids, wired) {
  const away = wired ? [] : ids.filter((id) => all[id].cable);
  return [
    ids.filter((id) => !away.includes(id)),
    unavailable(away, "the phone isn't on a cable"),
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

// Before the first step, iOS can ask for the passcode, such as after a restart.
const locked = (log) =>
  !/^@@ case /m.test(log) &&
  log.includes("Timed out while enabling automation mode") &&
  "someone must enter the passcode on the phone, to allow UI automation";

// Everything that happens while this run has the phone. `tools` are the real ones below.
export function phone(asked, installed, tools) {
  const { device, wired } = tools.connected();
  const [ids, away] = reachable(asked, wired);
  const old = tools.journal.read();
  const first = old ? recovery(old.text, old.log ?? "") : "";
  const over = first
    .split(/^(?=case )/m)
    .filter((part) => /^while meal-/m.test(part))
    .map((part) => part.match(/^set day = (.*)$/m)?.[1])
    .filter((day, i, days) => day !== tools.day && days.indexOf(day) === i);
  const warnings = [
    old &&
      old.log === undefined &&
      /^case (?!recover-)/m.test(old.text) &&
      "Its log is gone, so look for meals named Test, and check the goals and pins.",
    over.length &&
      `It ran on ${over.join(" and ")}, and a day that is over can't be changed. Its meals may still be there.`,
  ].filter(Boolean);
  const left = (waiting) => {
    const text = [...warnings, first && waiting].filter(Boolean).join(" ");
    return text && { left: text };
  };
  if (!ids.length && !first) return { device, cases: away, ...left() };
  if (!installed && !tools.build())
    return {
      device,
      cases: unavailable(asked, "the app didn't build or install"),
      ...left("Its clean-up is still waiting."),
    };
  const run = (text, part) => {
    tools.journal.write(text, part);
    const log = tools.run(text, part);
    // Until every clean-up is done, the next run needs to know.
    const clean = !recovery(text, log);
    if (clean) tools.journal.remove();
    return { log, clean };
  };
  // On its own first. Otherwise a case could take a goal that wasn't put back for the real one.
  const before = first && run(first, "cleanup");
  if (before && !before.clean) {
    const why = locked(before.log);
    return {
      device,
      cases: unavailable(asked, why || "the last run's clean-up failed"),
      ...left(
        why
          ? "Its clean-up is still waiting."
          : "Cleaning it up failed. Look at the phone.",
      ),
    };
  }
  const text = script(ids, tools.number, tools.day);
  const log = ids.length ? run(text, "steps").log : "";
  const why = locked(log);
  const found = why ? unavailable(ids, why) : results(ids, log);
  return { device, cases: [...found, ...away], ...left() };
}

function realTools(dir) {
  const log = (part) => join(`${dir}-${part}`, "log.txt");
  // One phone, several worktrees. phone.py lets only one of them use it, and this. macOS
  // empties the temporary folder when it restarts.
  const journal = join(
    homedir(),
    "Library/Application Support/today-regression.json",
  );
  const read = (file) =>
    existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const day = new Date().toLocaleDateString("en-CA");
  return {
    connected,
    day,
    number: 10000 + Math.floor(Math.random() * 80000),
    journal: {
      read() {
        const old = read(journal) && JSON.parse(read(journal));
        return old && { ...old, log: read(old.log) };
      },
      write: (text, part) =>
        writeFileSync(journal, JSON.stringify({ log: log(part), text }), {
          mode: 0o600,
        }),
      remove: () => rmSync(journal, { force: true }),
    },
    build() {
      console.log("Building and installing the app.");
      const built = within(35, "npm", ["run", "build:phone"], {
        cwd: join(root, "mobile"),
        stdio: "inherit",
      });
      return built.status === 0;
    },
    run(text, part) {
      console.log(`Running the ${part} on the phone.`);
      const name = `${basename(dir)}-${part}`;
      const minutes = part === "cleanup" ? 8 : 40;
      within(minutes, "bash", [join(root, "scripts/phone.sh"), name], {
        input: text,
        stdio: ["pipe", "inherit", "inherit"],
        env: { ...process.env, STEPS_LIMIT: String(limit) },
      });
      return read(log(part)) ?? "";
    },
  };
}

// The build, a clean-up and the cases together get less than the 90 minutes that phone.py allows.
// A timeout stops only the first process, and Xcode would go on using the phone.
function within(minutes, command, args, options) {
  const ran = spawnSync(command, args, {
    ...options,
    timeout: minutes * 60_000,
  });
  if (ran.error?.code === "ETIMEDOUT")
    for (const signal of ["-TERM", "-KILL"]) {
      // Only in this process's own group.
      spawnSync("pkill", [
        signal,
        "-g",
        "0",
        "-f",
        "xcodebuild|devicectl|phone\\.sh",
      ]);
      spawnSync("sleep", ["5"]);
    }
  return ran;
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

// Why phone.py didn't run anything, if it says so.
export const notAvailable = (output) =>
  output.match(/^PHONE NOT AVAILABLE: (.*)\.$/m)?.[1];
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
  const why = notAvailable(ran.stdout);
  if (why) return no(why);
  const file = join(dir, "phone.json");
  if (!existsSync(file))
    return {
      ...platform,
      cases: unavailable(ids, "the run stopped early", "interrupted"),
    };
  return { ...platform, ...JSON.parse(readFileSync(file, "utf8")) };
}

// #127 brings the emulator, its demo server and a flow. Running that belongs here once it's on main.
export const android = (ids) => ({
  platform: "android",
  device: "Android emulator",
  cases: unavailable(ids, "the Android app isn't on this branch"),
});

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
    const names = [...new Set(list.split(","))];
    const wrong = names.find((name) => !known.includes(name));
    if (wrong === undefined) return names;
    console.error(`No ${what} ${wrong}. Use ${known.join(", ")}.`);
    process.exit(2);
  };
  const picked = values.case && named(values.case, Object.keys(all), "case");
  if (values["on-phone"])
    return writeFileSync(
      join(values["on-phone"], "phone.json"),
      JSON.stringify(
        phone(picked, values.installed, realTools(values["on-phone"])),
      ),
    );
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
          [
            git("diff", "--name-only", "--merge-base", "origin/main"),
            git("ls-files", "--others", "--exclude-standard"),
          ]
            .join("\n")
            .split("\n")
            .filter(Boolean),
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
  if (platform !== "ios") report.platforms.push(android(ids));
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(dir, "report.md"), markdown(report) + "\n");
  console.log(`\n${markdown(report)}\n\nSaved in ${dir}`);
  process.exitCode = exitCode(report);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
