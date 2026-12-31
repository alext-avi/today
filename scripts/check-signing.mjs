// Checks the build Apple is about to get. An export can succeed with a
// permission missing, and the app would then fail quietly on the phone.
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const group = "com.apple.security.application-groups";
const parts = {
  ".": [
    group,
    "aps-environment",
    "com.apple.developer.applesignin",
    "com.apple.developer.healthkit",
    "com.apple.developer.healthkit.background-delivery",
  ],
  "PlugIns/TodayWidget.appex": [group, "aps-environment"],
  "Watch/TodayWatch.app": [group],
  "Watch/TodayWatch.app/PlugIns/TodayComplications.appex": [group],
};
export function problems(read) {
  return Object.entries(parts).flatMap(([part, wanted]) => {
    const has = read(part);
    const found = wanted
      .filter((key) => !has[key] || has[key].length === 0)
      .map((key) => part + " has no " + key);
    if (has["aps-environment"] && has["aps-environment"] !== "production")
      found.push(part + " uses the development push service");
    if (has["get-task-allow"]) found.push(part + " is a development build");
    return found;
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const found = problems((part) => {
    const plist = execFileSync(
      "codesign",
      ["-d", "--entitlements", "-", "--xml", join(process.argv[2], part)],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    return JSON.parse(
      execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], {
        input: plist,
      }),
    );
  });
  if (found.length) throw Error(found.join("\n"));
  console.log("All four parts are signed for distribution");
}
