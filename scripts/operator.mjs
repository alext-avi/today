// Runs the deployment: invites and telemetry. The operator key can't open a diary.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
export async function operator(path, body) {
  const { OPERATOR_KEY, TODAY_URL } = parseEnv(
    readFileSync(new URL("../.env.operator", import.meta.url), "utf8"),
  );
  const url = new URL("/operator/" + path, TODAY_URL);
  if (url.protocol !== "https:" || !(OPERATOR_KEY?.length >= 32))
    throw Error("Set OPERATOR_KEY and TODAY_URL in the private .env.operator.");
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
  if (!r.ok) throw Error("Request failed (HTTP " + r.status + ")");
  return r.json();
}
