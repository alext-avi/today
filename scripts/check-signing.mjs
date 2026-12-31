// Checks the signed build before Apple gets it. An export can succeed with a
// permission missing, and the app would then fail quietly on the phone.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const group = "com.apple.security.application-groups";
export const parts = {
  "Today.app": [
    group,
    "aps-environment",
    "com.apple.developer.applesignin",
    "com.apple.developer.healthkit",
    "com.apple.developer.healthkit.background-delivery",
  ],
  "Today.app/PlugIns/TodayWidget.appex": [group, "aps-environment"],
  "Today.app/Watch/TodayWatch.app": [group],
  "Today.app/Watch/TodayWatch.app/PlugIns/TodayComplications.appex": [group],
};
// `built` and `signed` hold each part's permissions before and after Apple's
// signing. The list above catches one the build lost, `built` one it added since.
export function problems(built, signed) {
  return [...new Set([...Object.keys(parts), ...Object.keys(built)])].flatMap(
    (part) => {
      const has = signed[part] ?? {};
      const found = [
        ...new Set([...(parts[part] ?? []), ...Object.keys(built[part] ?? {})]),
      ]
        .filter((key) => !has[key] || has[key].length === 0)
        .map((key) => part + " has no " + key);
      // The parts share data only through the same group.
      const shared = signed["Today.app"]?.[group] ?? [];
      if (
        shared.length &&
        has[group]?.length &&
        `${has[group]}` !== `${shared}`
      )
        found.push(part + " has another app group");
      if (has["aps-environment"] && has["aps-environment"] !== "production")
        found.push(part + " uses the development push service");
      if (has["get-task-allow"]) found.push(part + " is a development build");
      return found;
    },
  );
}
function permissions(app) {
  const inside = readdirSync(app, { recursive: true }).filter((path) =>
    /\.(app|appex)$/.test(path),
  );
  return Object.fromEntries(
    ["", ...inside].map((part) => {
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
      return [join("Today.app", part), JSON.parse(json)];
    }),
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [built, signed] = process.argv.slice(2).map(permissions);
  const found = problems(built, signed);
  if (found.length) throw Error(found.join("\n"));
  console.log("Signed for distribution: " + Object.keys(signed).join(", "));
}
