import test from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { server } from "../worker/mcp.mjs";
import { readdirSync, readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const files = (folder) =>
  readdirSync(new URL(folder, root), { recursive: true })
    .map((f) => folder + f)
    .filter((f) => /\.(tsx?|mjs|swift|js|plist)$/.test(f));
// What may still say Today: names that an update would break, TypeScript's type
// for the day, and sentences about the day itself.
const kept = [
  /X-Today-(Source|Targets|Request-Id|Receipt)/g,
  /<string>Today<\/string>/g,
  /\btype Today\b|^import .*\bToday\b.*/g,
  /\bToday \| null|\bToday\[|<T?( = )?Today[,>]|\bd: Today\b|^ {2}Today,$/g,
  /"Today’s (log|highlight) |"Today's goals are|"Today is about more than/g,
  /metadata: \{ label: "Today"/g,
  /"name": "Today"|"INAlternativeAppName": "Today"/g,
];

test("people see nackly, and never an earlier name", () => {
  const missed = [
    "mobile/app.json",
    "mobile/App.tsx",
    "mobile/App.web.tsx",
    "mobile/diary.ts",
    "mobile/welcome.ts",
    ...files("mobile/ui/"),
    ...files("mobile/targets/"),
    ...files("mobile/modules/today/ios/"),
    ...files("worker/"),
  ].flatMap((file) =>
    read(file)
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      // In \nToday the n would hide the start of the word.
      .map((line) => line.replaceAll("\\n", " "))
      .map((line) => kept.reduce((l, k) => l.replace(k, ""), line))
      .filter((line) => /\b(Today|nack)\b/.test(line))
      // Two places help people find what they added under the old name.
      .filter(
        (line) =>
          !/it’s called Today if you|may still be called Today/.test(line),
      )
      .map((line) => file + ": " + line.trim()),
  );
  assert.deepEqual(missed, []);
});

test("an update keeps the identifiers that phones and chat apps rely on", () => {
  const { expo } = JSON.parse(read("mobile/app.json"));
  // The Xcode project, its targets and every build script use this name.
  assert.equal(expo.name, "Today");
  assert.equal(expo.ios.infoPlist.CFBundleDisplayName, "nackly");
  assert.deepEqual(expo.ios.infoPlist.INAlternativeAppNames, [
    { INAlternativeAppName: "Today" },
  ]);
  assert.equal(expo.ios.bundleIdentifier, "com.alexanderjthomas.today");
  assert.deepEqual(
    expo.ios.entitlements["com.apple.security.application-groups"],
    ["group.com.alexanderjthomas.today"],
  );
  const swift = files("mobile/targets/").map(read).join("\n");
  const kinds = [...swift.matchAll(/kind: "(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(kinds.sort(), [
    "TodayCalories",
    "TodayGoals",
    "TodayProtein",
    "TodayTarget",
    "TodayWidget",
  ]);
});

test("chat apps show nackly for the server they already know", async () => {
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await server({}, false).connect(remote);
  await client.connect(local);
  const { name, title } = client.getServerVersion();
  assert.deepEqual([name, title], ["today-nutrition", "nackly"]);
  await client.close();
});
