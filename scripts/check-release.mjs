// Proves the test sign-in is absent from an app built for a real server. Builds
// the local variant too, so a renamed marker can't make this pass by accident.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const mobile = fileURLToPath(new URL("../mobile", import.meta.url));
const markers = ["127.0.0.1:8790", "Sign in as ", "test-login"];
const servers = ["https://today.example", "http://localhost:8787.example"];
function found(server, build) {
  const out = mkdtempSync(join(tmpdir(), "today-bundle-"));
  try {
    execFileSync(
      "npx",
      // Plain JavaScript, so the text can be searched.
      ["expo", "export", "-p", "ios", "--no-bytecode", "--output-dir", out],
      {
        cwd: mobile,
        env: {
          ...process.env,
          CI: "1",
          EXPO_NO_DOTENV: "1",
          EXPO_PUBLIC_SERVER: server,
          EXPO_PUBLIC_TODAY_BUILD: build,
        },
        stdio: "pipe",
      },
    );
    const code = readdirSync(out, { recursive: true })
      .filter((f) => /\.(js|hbc)$/.test(f))
      .map((f) => readFileSync(join(out, f), "utf8"))
      .join("");
    if (!code.includes("Open demo diary")) throw Error("No app code found");
    if (!code.includes(build))
      throw Error("The bundler reused the number of an earlier build");
    if (servers.some((s) => code.includes(s) !== (s === server)))
      throw Error("The bundler reused the server of an earlier build");
    return markers.filter((m) => code.includes(m));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
// Or search an app you already built: npm run test:release -- path/to/Today.app
if (process.argv[2]) {
  const code = readFileSync(join(process.argv[2], "main.jsbundle"), "latin1");
  const leaked = markers.filter((m) => code.includes(m));
  if (!code.includes("Open demo diary"))
    throw Error("This isn't a build of the current app.");
  if (leaked.length) throw Error("The test sign-in is in this app: " + leaked);
  console.log("This app does not contain the test sign-in");
  process.exit();
}
const local = found("http://localhost:8787", "release-check-1");
if (local.length !== markers.length)
  throw Error("The local build is missing its test sign-in: " + local);
// Each differs from the one before in one value, so a stale one shows.
for (const [server, build] of [
  [servers[0], "release-check-1"],
  [servers[0], "release-check-2"],
  [servers[1], "release-check-2"],
  ["", "release-check-2"],
]) {
  const leaked = found(server, build);
  if (leaked.length)
    throw Error("Test sign-in reached a release build: " + leaked);
}
console.log("Test sign-in is in local builds only");
