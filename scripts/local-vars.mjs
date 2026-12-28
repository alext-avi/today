// Writes random local-only secrets to .dev.vars once. Never use them in production.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
const random = () => randomBytes(32).toString("hex");
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).trim();
const vars = {
  HASH_KEY: random(),
  ENCRYPTION_KEY: random(),
  OPERATOR_KEY: random(),
  APPLE_TEAM_ID: "TEAM",
  APPLE_KEY_ID: "KEY",
  APPLE_SERVICES_ID: "com.example.today.web",
  APPLE_PRIVATE_KEY: pem.replaceAll("\n", "\\n"),
  // The integration test runs a stand-in for Apple here.
  APPLE_TEST_ORIGIN: "http://127.0.0.1:8790",
};
try {
  writeFileSync(
    new URL("../.dev.vars", import.meta.url),
    Object.entries(vars)
      .map(([k, v]) => `${k}="${v}"\n`)
      .join(""),
    { mode: 0o600, flag: "wx" },
  );
  console.log("Created .dev.vars");
} catch (e) {
  if (e.code !== "EEXIST") throw e;
  // Names only. Never print a value.
  const present = parseEnv(
    readFileSync(new URL("../.dev.vars", import.meta.url), "utf8"),
  );
  const missing = Object.keys(vars).filter((name) => !present[name]);
  if (missing.length) {
    console.error(
      ".dev.vars is missing " +
        missing.join(", ") +
        ". Add them, or move the file away and run this again.",
    );
    process.exit(1);
  }
  console.log(".dev.vars already exists. Left it unchanged.");
}
