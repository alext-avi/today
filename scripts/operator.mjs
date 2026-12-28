// Runs the deployment: invites and telemetry. The operator key can't open a diary.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
export function fail(message) {
  console.error(message);
  process.exit(1);
}
export async function operator(path, body) {
  let settings = {};
  try {
    settings = parseEnv(
      readFileSync(new URL("../.env.operator", import.meta.url), "utf8"),
    );
  } catch {}
  const { OPERATOR_KEY = "", TODAY_URL = "" } = settings;
  // Checked here because fetch prints a malformed header, key and all.
  if (
    !/^[\x21-\x7e]{32,}$/.test(OPERATOR_KEY) ||
    !/^https:\/\/\S+$/.test(TODAY_URL)
  )
    fail(
      "Set OPERATOR_KEY and an https TODAY_URL in the private .env.operator.",
    );
  const url = new URL("/operator/" + path, TODAY_URL);
  const r = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + OPERATOR_KEY,
      "content-type": "application/json",
    },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    const { error } = await r.json().catch(() => ({}));
    fail((error ?? "Request failed.") + " (HTTP " + r.status + ")");
  }
  return r.json();
}
