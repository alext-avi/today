import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  renameSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  constants,
  existsSync,
} from "node:fs";
import { join, basename, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const mobile = fileURLToPath(new URL("../mobile/", import.meta.url));
const archive = join(mobile, "screenshots");
const image = /\.(png|jpe?g|webp|heic)$/i;

export function buildDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function label(date, sequence, pr = "") {
  if (
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    (pr && !/^[1-9]\d*$/.test(pr))
  )
    throw Error("Invalid build sequence or PR number");
  return (
    date.slice(2).replaceAll("-", "") +
    "." +
    String(sequence).padStart(2, "0") +
    (pr ? "-PR" + pr : "")
  );
}
// Apple refuses a build number it has seen, so a rerun on GitHub adds a part.
export const appleVersion = (version, attempt) =>
  Number(attempt) > 1 ? version + "." + attempt : version;
export function allocate(root, date, pr, run, privateRoot) {
  const day = join(root, date);
  mkdirSync(day, { recursive: true });
  const privateDay = privateRoot && join(privateRoot, date);
  if (privateDay) mkdirSync(privateDay, { recursive: true, mode: 0o700 });
  // Older builds may have lost their reservation when one tree was cleared.
  const existing = new Set(
    [day, privateDay]
      .filter(Boolean)
      .flatMap((d) => readdirSync(d).map((name) => name.split("-")[0])),
  );
  // Reserve the sequence atomically, including across parallel local builds.
  for (let i = run ?? 1; ; i++) {
    const id = label(date, i, pr);
    if (existing.has(id.split("-")[0])) {
      if (run) throw Error("Build number already used");
      continue;
    }
    mkdirSync(join(day, ".numbers"), { recursive: true });
    try {
      mkdirSync(join(day, ".numbers", String(i)));
      if (privateDay) mkdirSync(join(privateDay, id), { mode: 0o700 });
    } catch (e) {
      if (e.code === "EEXIST" && !run) continue;
      throw e;
    }
    const dir = join(day, id);
    mkdirSync(dir);
    return { date, id, dir, version: id.split("-")[0] };
  }
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const path = join(dir, f.name);
    if (f.isDirectory() && !f.name.startsWith(".")) return files(path);
    return f.isFile() && image.test(f.name) ? [path] : [];
  });
}
export function collect(dir, source, kind) {
  const dest = join(dir, kind);
  for (const path of files(source)) {
    const name = relative(source, path);
    const target = join(dest, name);
    mkdirSync(join(target, ".."), { recursive: true });
    copyFileSync(path, target, constants.COPYFILE_EXCL);
  }
}
const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const numeric = new Intl.Collator("en", { numeric: true });
export function index(root) {
  mkdirSync(root, { recursive: true });
  const groups = new Map();
  for (const path of files(root).sort(numeric.compare)) {
    const [day, id, ...rest] = relative(root, path).split("/");
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !rest.length) continue;
    const key = day + " / " + id;
    if (!groups.has(key)) groups.set(key, []);
    const url = [day, id, ...rest].map(encodeURIComponent).join("/");
    groups
      .get(key)
      .push(
        '<a href="' +
          url +
          '"><img loading="lazy" src="' +
          url +
          '" alt="">' +
          escape(rest.length > 1 ? rest[0] + " / " + rest.at(-1) : rest[0]) +
          "</a>",
      );
  }
  const body = [...groups]
    .reverse()
    .map(
      ([key, links]) =>
        "<h2>" +
        escape(key) +
        " · " +
        links.length +
        "</h2><section>" +
        links.join("") +
        "</section>",
    )
    .join("");
  writeFileSync(
    join(root, "index.html"),
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Today screenshots</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:16px system-ui;margin:4vw}section{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,225px),1fr));gap:24px}a{overflow-wrap:anywhere;color:LinkText}img{display:block;width:100%;height:360px;object-fit:contain;margin-bottom:10px}h2{margin-top:3rem}</style><h1>Today screenshots</h1><p>New York build dates. Legacy groups use capture dates.</p>' +
      body +
      "</html>",
  );
}

// Keep private diagnostics and device binaries outside the shareable screenshot gallery.
export function artifactIndex(root) {
  mkdirSync(root, { recursive: true });
  const rows = [];
  for (const day of readdirSync(root).sort().reverse()) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
    for (const entry of readdirSync(join(root, day), {
      withFileTypes: true,
    }).sort((a, b) => numeric.compare(b.name, a.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = join(root, day, entry.name);
      const url = day + "/" + encodeURIComponent(entry.name) + "/";
      const manifest = join(dir, "build.json");
      let meta = {};
      if (existsSync(manifest)) {
        try {
          const data = JSON.parse(readFileSync(manifest, "utf8"));
          if (!data || typeof data !== "object" || Array.isArray(data))
            throw Error();
          meta = data;
        } catch {
          meta = { status: "Unreadable build metadata" };
        }
      }
      const links = readdirSync(dir, { withFileTypes: true })
        .filter(
          (f) => !f.name.startsWith(".") && (f.isDirectory() || f.isFile()),
        )
        .map(
          (f) =>
            '<a href="' +
            url +
            encodeURIComponent(f.name) +
            (f.isDirectory() ? "/" : "") +
            '">' +
            escape(f.name) +
            "</a>",
        )
        .join(" · ");
      rows.push(
        "<article><h2>" +
          escape(day + " / " + entry.name) +
          "</h2><p>" +
          escape(
            [
              typeof meta.mode === "string" ? meta.mode : "",
              typeof meta.status === "string" ? meta.status : "",
              typeof meta.commit === "string" ? meta.commit.slice(0, 8) : "",
              meta.dirty ? "local changes" : "",
            ]
              .filter(Boolean)
              .join(" · "),
          ) +
          "</p>" +
          links +
          "</article>",
      );
    }
  }
  writeFileSync(
    join(root, "index.html"),
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Today builds</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:16px/1.6 system-ui;margin:4vw;overflow-wrap:anywhere}article{border-top:1px solid GrayText;margin-top:2rem}a{color:LinkText}</style><h1>Today builds</h1><a href="../screenshots/index.html">Screenshot gallery</a>' +
      rows.join("") +
      "</html>",
  );
}
function catalog() {
  index(archive);
  artifactIndex(join(mobile, "artifacts"));
}
function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "index") return catalog();
  if (mode === "add") {
    const [id, ...paths] = args;
    if (!/^\d{6}\.\d{2,}(-PR[1-9]\d*)?$/.test(id) || !paths.length)
      throw Error("Expected a build ID and image paths");
    const dir = join(
      archive,
      "20" + id.slice(0, 2) + "-" + id.slice(2, 4) + "-" + id.slice(4, 6),
      id,
    );
    if (!existsSync(join(dir, "build.json"))) throw Error("Unknown build");
    mkdirSync(join(dir, "manual"), { recursive: true });
    for (const path of paths) {
      if (!image.test(path)) throw Error("Expected screenshot files");
      copyFileSync(
        path,
        join(dir, "manual", basename(path)),
        constants.COPYFILE_EXCL,
      );
    }
    return catalog();
  }
  const env = process.env;
  const date = env.TODAY_BUILD_DATE || buildDate();
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw Error("Invalid build date");
  const { id, dir, ...reserved } = allocate(
    archive,
    date,
    env.TODAY_PR,
    env.GITHUB_ACTIONS ? Number(env.GITHUB_RUN_NUMBER) : undefined,
    join(mobile, "artifacts"),
  );
  const version = appleVersion(reserved.version, env.GITHUB_RUN_ATTEMPT);
  const git = (...args) =>
    execFileSync("git", args, { cwd: mobile, encoding: "utf8" }).trim();
  const artifacts = join(mobile, "artifacts", date, id);

  const record = {
    id,
    date,
    version,
    mode,
    commit: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
    started: new Date(),
    run: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
  };
  function manifest(status) {
    for (const folder of [dir, artifacts]) {
      const temp = join(folder, ".build.json.tmp");
      writeFileSync(
        temp,
        JSON.stringify({ ...record, status }, null, 2) + "\n",
      );
      renameSync(temp, join(folder, "build.json"));
    }
  }
  manifest(mode === "ci" ? "compile" : "started");
  artifactIndex(join(mobile, "artifacts"));
  console.log("Today build " + id + " → " + dir);
  const values = {
    EXPO_PUBLIC_TODAY_BUILD: id,
    TODAY_BUNDLE_VERSION: version,
    TODAY_ARTIFACTS: artifacts,
  };
  if (env.GITHUB_ENV) {
    for (const [key, value] of Object.entries(values))
      writeFileSync(env.GITHUB_ENV, key + "=" + value + "\n", { flag: "a" });
  }
  if (mode === "ci") return;
  if (mode === "ios") {
    values.XCODE_XCCONFIG_FILE = join(artifacts, "build.xcconfig");
    writeFileSync(
      values.XCODE_XCCONFIG_FILE,
      "CURRENT_PROJECT_VERSION = " + version + "\n",
    );
  }
  if (!args.length) throw Error("Missing build command");
  const result = spawnSync(args[0], args.slice(1), {
    cwd: mobile,
    stdio: "inherit",
    env: { ...env, ...values },
  });
  if (mode === "web" || mode === "native") {
    const source = join(artifacts, mode);
    if (existsSync(source)) collect(dir, source, mode);
  }
  manifest(result.status === 0 ? "passed" : "failed");
  catalog();
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
