import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = mkdtempSync(join(tmpdir(), "today-android-"));
try {
  execFileSync(
    "npx",
    [
      "expo",
      "export",
      "-p",
      "android",
      "--no-bytecode",
      "--clear",
      "--output-dir",
      out,
    ],
    {
      env: {
        ...process.env,
        CI: "1",
        EXPO_NO_DOTENV: "1",
        EXPO_PUBLIC_SERVER: "http://127.0.0.1:4190",
      },
    },
  );
  const bundle = readdirSync(out, { recursive: true })
    .filter((f) => f.endsWith(".js"))
    .map((f) => readFileSync(join(out, f), "utf8"))
    .join("");
  if (
    bundle.includes("Open demo diary") ||
    bundle.includes("127.0.0.1:4190") ||
    !bundle.includes("Android sign-in is not available yet")
  )
    throw Error("Expected an Android release without the demo client");
  console.log("Android release excludes the local diary");
} finally {
  rmSync(out, { recursive: true, force: true });
}
