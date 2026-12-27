import { parseArgs } from "node:util";
import { operator } from "./operator.mjs";
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { uses: { type: "string" }, days: { type: "string" } },
});
const [action = "create", id] = positionals;
const when = (at) => new Date(at).toISOString();
if (action === "create") {
  const { code, uses, expiresAt } = await operator("invites", {
    uses: Number(values.uses ?? 1),
    days: Number(values.days ?? 14),
  });
  console.log(`${code}\nUses: ${uses}. Expires ${when(expiresAt)}.`);
  console.log("This code can't be shown again.");
} else if (action === "list") {
  const { invites } = await operator("invites");
  console.table(
    invites.map((i) => ({
      id: i.id,
      usesLeft: i.usesLeft,
      created: when(i.createdAt),
      expires: when(i.expiresAt),
    })),
  );
} else if (action === "revoke" && id) {
  await operator("revoke_invite", { id });
  console.log("Revoked.");
} else
  throw Error(
    "Use npm run invite -- [create --uses 1 --days 14 | list | revoke ID]",
  );
