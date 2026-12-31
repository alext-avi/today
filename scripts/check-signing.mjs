// Checks the signed build before Apple gets it. An export can succeed with a
// permission missing, and the app would then fail quietly on the phone.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// `before` and `after` map each part of the app to its permissions.
export function problems(before, after) {
  return Object.entries(before).flatMap(([part, wanted]) => {
    const has = after[part] ?? {};
    const found = Object.keys(wanted)
      .filter((key) => !has[key] || has[key].length === 0)
      .map((key) => part + " has no " + key);
    if (has["aps-environment"] && has["aps-environment"] !== "production")
      found.push(part + " uses the development push service");
    if (has["get-task-allow"]) found.push(part + " is a development build");
    return found;
  });
}
function permissions(app) {
  const parts = readdirSync(app, { recursive: true }).filter((path) =>
    /\.(app|appex)$/.test(path),
  );
  return Object.fromEntries(
    ["", ...parts].map((part) => {
      const plist = execFileSync(
        "codesign",
        ["-d", "--entitlements", "-", "--xml", join(app, part)],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      const json = execFileSync(
        "plutil",
        ["-convert", "json", "-o", "-", "-"],
        {
          input: plist,
        },
      );
      return ["Today.app/" + part, JSON.parse(json)];
    }),
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [before, after] = process.argv.slice(2).map(permissions);
  const found = problems(before, after);
  if (Object.keys(before).length < 4)
    found.push("A part of the app is missing");
  if (found.length) throw Error(found.join("\n"));
  console.log("Signed for distribution: " + Object.keys(before).join(", "));
}
