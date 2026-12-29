import { operator } from "./operator.mjs";
const query = new URLSearchParams();
for (const arg of process.argv.slice(2)) {
  if (arg === "--issues") query.set("issues", "1");
  else if (/^[a-f0-9]{8}$/.test(arg)) query.set("ref", arg);
  else
    throw Error(
      "Use npm run diagnostics -- [--issues] [eight-character reference]",
    );
}
const { events, oldKeyHashes, oldKeyTokens } = await operator(
  "diagnostics?" + query,
);
console.table(
  events.map(
    ({
      at,
      id,
      source,
      operation,
      status,
      duration,
      clientAt,
      clientMs,
      clientResult,
    }) => ({
      utc: new Date(at).toISOString(),
      ref: id.slice(0, 8),
      source,
      operation,
      status,
      ms: duration,
      client: clientResult ?? "",
      clientMs: clientMs ?? "",
      clientUTC: clientAt ? new Date(clientAt).toISOString() : "",
    }),
  ),
);
// While ENCRYPTION_KEY is being rotated, the previous key is needed until this is 0.
console.log("Apple tokens still on an earlier encryption key: " + oldKeyTokens);

console.log(
  "Active credentials and invites on an earlier hash key: " + oldKeyHashes,
);
