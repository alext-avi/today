import { parseArgs } from "node:util";
import { fail, operator } from "./operator.mjs";
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { uses: { type: "string" }, days: { type: "string" } },
});
const [action = "create", id] = positionals;
const when = (at) => new Date(at).toISOString();
if (action === "create") {
  const wanted = Number(values.uses ?? 1),
    days = Number(values.days ?? 14);
  if (!(Number.isInteger(wanted) && wanted >= 1 && wanted <= 100))
    fail("--uses must be a whole number from 1 to 100.");
  if (!(Number.isInteger(days) && days >= 1 && days <= 365))
    fail("--days must be a whole number from 1 to 365.");
  const { id, code, uses, expiresAt } = await operator("invites", {
    uses: wanted,
    days,
  });
  console.log(`${code}\nUses: ${uses}. Expires ${when(expiresAt)}. Id: ${id}`);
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
  fail("Use npm run invite -- [create --uses 1 --days 14 | list | revoke ID]");
