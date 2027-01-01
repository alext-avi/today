import assert from "node:assert/strict";
import { androidLoginEnabled } from "../mobile/android-login.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function check(platform, server, enabled, expected) {
  const out = mkdtempSync(join(tmpdir(), "nackly-login-"));
  try {
    const env = {
      ...process.env,
      CI: "1",
      EXPO_NO_DOTENV: "1",
      EXPO_PUBLIC_SERVER: server,
    };
    if (enabled === undefined) delete env.EXPO_PUBLIC_GOOGLE_SIGN_IN;
    else env.EXPO_PUBLIC_GOOGLE_SIGN_IN = enabled;
    execFileSync(
      "npx",
      [
        "expo",
        "export",
        "-p",
        platform,
        "--no-bytecode",
        "--clear",
        "--output-dir",
        out,
      ],
      { env, stdio: "pipe" },
    );
    const bundle = readdirSync(out, { recursive: true })
      .filter((f) => f.endsWith(".js"))
      .map((f) => readFileSync(join(out, f), "utf8"))
      .join("");
    if (
      !bundle ||
      bundle.includes("google/session") !== expected ||
      bundle.includes("google/challenge") !== expected ||
      (platform === "android" &&
        !expected &&
        (!bundle.includes("Android sign-in is not available yet") ||
          bundle.includes("Open demo diary")))
    )
      throw Error("Unexpected sign-in configuration for " + platform);
    console.log(
      platform,
      server,
      enabled ?? "default",
      "Google login",
      expected ? "included" : "excluded",
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
check("android", "https://example.invalid", undefined, true);
check("android", "https://example.invalid", "false", false);
// Metro retains conditional imports for URL checks. Exercise the same
// runtime predicate as the Android entry point for invalid origins.
for (const origin of [
  undefined,
  "http://127.0.0.1:4190",
  "https://",
  "https://name@host.invalid",
  "https://server.invalid/path",
]) {
  assert.equal(androidLoginEnabled(origin, "true"), false);
}
assert.equal(androidLoginEnabled("https://example.invalid"), true);
assert.equal(androidLoginEnabled("https://example.invalid/", "false"), false);
assert.equal(androidLoginEnabled("https://example.invalid/", "true"), true);
check("ios", "https://example.invalid", "true", false);
