import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  bundle,
  Denied,
  exchange,
  nonceFor,
  revokeToken,
  verifyIdentity,
  type AppleEnv,
} from "./apple.ts";
import {
  candidates,
  decrypt,
  encrypt,
  hash,
  mint,
  version,
  type Principal,
  type VaultEnv,
} from "./credentials.ts";
import { Conflict, keepGoals, localDay } from "./diary.ts";
export type AccountEnv = VaultEnv & AppleEnv;
const HOUR = 3600000,
  DAY = 24 * HOUR;
// From sign-in, however often it is used. Then the person connects again.
export const CONNECTION_LIFE = 30 * DAY;
const personal = z
  .string()
  .trim()
  .max(80)
  .regex(/^[^\x00-\x1f\x7f]*$/)
  .transform((s) => s || null);
// Offsets such as +05:00 are refused: they ignore DST and iOS can't read them.
export const zoneName = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  });
const signInInput = z.strictObject({
  identityToken: z.string().min(1).max(5000),
  authorizationCode: z.string().min(1).max(1000),
  nonce: z.string().min(32).max(200),
  invite: z.string().trim().max(100).optional(),
  firstName: personal.nullish(),
  lastName: personal.nullish(),
  zone: zoneName,
});
const profileInput = z.strictObject({
  firstName: personal.nullish(),
  lastName: personal.nullish(),
  zone: zoneName.optional(),
});
const keyInput = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  write: z.boolean(),
  days: z.int().min(1).max(3650).nullable(),
});
const accessInput = z.strictObject({ id: z.uuid() });
const inviteInput = z.strictObject({
  uses: z.int().min(1).max(100).default(1),
  days: z.int().min(1).max(365).default(14),
});
export const findUser = (db: D1Database, sub: string) =>
  db
    .prepare("SELECT id FROM users WHERE apple_sub=?")
    .bind(sub)
    .first<string>("id");
export const saveAppleToken = (
  env: AccountEnv,
  userId: string,
  client: string,
  token: string,
) =>
  env.DB.prepare(
    "INSERT INTO apple_tokens(user_id,client_id,token) VALUES(?,?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET token=excluded.token",
  ).bind(userId, client, encrypt(env, token, client));
// Counts this try and says whether it is within the hourly budget. Past the budget
// it stops writing, so refusing someone costs nothing.
export async function allowed(
  env: AccountEnv,
  purpose: string,
  subject: string,
  max: number,
  now = Date.now(),
) {
  const count = await env.DB.prepare(
    "INSERT INTO attempts(subject,hour,count) VALUES(?,?,1) ON CONFLICT(subject,hour) DO UPDATE SET count=count+1 WHERE count<? RETURNING count",
  )
    .bind(hash(env, purpose, subject).hash, Math.floor(now / HOUR), max)
    .first<number>("count");
  return typeof count === "number";
}
// Codes are read aloud and retyped, so ignore case, spaces and dashes.
const normalize = (code: string) =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, "");
async function usableInvite(
  env: AccountEnv,
  sub: string,
  code: string | undefined,
  now: number,
) {
  if (!code || !normalize(code))
    throw new Denied(
      "New accounts need an invite code. Enter yours and try again.",
      403,
      "invite_required",
    );
  if (!(await allowed(env, "attempt", sub, 10, now)))
    throw new Denied("Too many tries. Wait an hour.", 429, "slow_down");
  const id = await env.DB.prepare(
    "SELECT id FROM invites WHERE hash IN (?,?) AND uses_left>0 AND expires_at>?",
  )
    .bind(...candidates(env, "invite", normalize(code)), now)
    .first<string>("id");
  if (!id)
    throw new Denied(
      "That invite code isn't valid. Check it or ask for a new one.",
      403,
      "invite_invalid",
    );
  return id;
}
export async function signIn(env: AccountEnv, raw: unknown, now = Date.now()) {
  const input = signInInput.parse(raw);
  const client = bundle(env);
  const sub = await verifyIdentity(
    env,
    input.identityToken,
    client,
    nonceFor(input.nonce),
  );
  let userId = await findUser(env.DB, sub);
  // Check the invite before spending Apple's one-time code.
  const invite = userId
    ? null
    : await usableInvite(env, sub, input.invite, now);
  const apple = await exchange(env, client, input.authorizationCode);
  if ((await verifyIdentity(env, apple.idToken, client, null)) !== sub)
    throw new Denied("Apple could not confirm this sign-in. Try again.");
  const created = !userId;
  try {
    if (invite) {
      const id = crypto.randomUUID();
      // One transaction: the account exists only if the invite had a use left.
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO users(id,apple_sub,first_name,last_name,zone,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM invites WHERE id=? AND uses_left>0 AND expires_at>?) ON CONFLICT(apple_sub) DO NOTHING",
        ).bind(
          id,
          sub,
          input.firstName ?? null,
          input.lastName ?? null,
          input.zone,
          now,
          invite,
          now,
        ),
        env.DB.prepare(
          "UPDATE invites SET uses_left=uses_left-1 WHERE id=? AND EXISTS(SELECT 1 FROM users WHERE id=?)",
        ).bind(invite, id),
      ]);
      userId = await findUser(env.DB, sub);
      if (!userId)
        throw new Denied(
          "That invite code was just used. Ask for a new one.",
          403,
          "invite_invalid",
        );
    }
    const session = mint(
      env,
      userId!,
      "session",
      { name: "iPhone", write: true },
      now,
    );
    const child = (
      kind: "widget" | "targets" | "log" | "favorite",
      name: string,
      write: boolean,
    ) => mint(env, userId!, kind, { name, write, parent: session.id }, now);
    const widget = child("widget", "Widgets and Watch", false);
    const log = child("log", "Siri meals", true);
    const favorite = child("favorite", "Siri favorites", true);
    const targets = child("targets", "Siri targets", true);
    await env.DB.batch([
      session.statement,
      widget.statement,
      targets.statement,
      log.statement,
      favorite.statement,
      saveAppleToken(env, userId!, client, apple.refreshToken),
    ]);
    return {
      created,
      token: session.token,
      widget: widget.token,
      targets: targets.token,
      log: log.token,
      favorite: favorite.token,
    };
  } catch (error) {
    await queueRevocation(env, client, apple.refreshToken);
    throw error;
  }
}
// An exchange can finish after deletion or after an invite has been spent.
export async function queueRevocation(
  env: AccountEnv,
  client: string,
  token: string,
) {
  await env.DB.prepare(
    "INSERT INTO apple_revocations(client_id,token,created_at) VALUES(?,?,?)",
  )
    .bind(client, encrypt(env, token, client), Date.now())
    .run();
}
export function account(env: AccountEnv, who: Principal) {
  const { DB: db } = env;
  const { userId } = who;
  async function read() {
    const [users, credentials, connections] = await db.batch<
      Record<string, unknown>
    >([
      db
        .prepare(
          "SELECT first_name AS firstName,last_name AS lastName,zone FROM users WHERE id=?",
        )
        .bind(userId),
      db
        .prepare(
          "SELECT id,kind,name,can_write AS write,created_at AS createdAt,used_at AS usedAt,expires_at AS expiresAt FROM credentials WHERE user_id=? AND kind IN ('session','mcp') ORDER BY created_at",
        )
        .bind(userId),
      db
        .prepare(
          "SELECT id,'connection' AS kind,name,can_write AS write,created_at AS createdAt,used_at AS usedAt,created_at+? AS expiresAt FROM connections WHERE user_id=? AND used_at>0 ORDER BY created_at",
        )
        .bind(CONNECTION_LIFE, userId),
    ]);
    return {
      ...(users.results[0] as {
        firstName: string | null;
        lastName: string | null;
        zone: string;
      }),
      access: [...credentials.results, ...connections.results].map((r) => ({
        ...r,
        write: !!r.write,
        current: r.id === who.id,
      })),
    };
  }
  return {
    read,
    async update(raw: unknown, now = new Date()) {
      const input = profileInput.parse(raw);
      const queries = [];
      const changingZone = input.zone !== undefined && input.zone !== who.zone;
      if (!changingZone && input.firstName !== undefined)
        queries.push(
          db
            .prepare("UPDATE users SET first_name=? WHERE id=?")
            .bind(input.firstName, userId),
        );
      if (!changingZone && input.lastName !== undefined)
        queries.push(
          db
            .prepare("UPDATE users SET last_name=? WHERE id=?")
            .bind(input.lastName, userId),
        );
      if (input.zone && input.zone !== who.zone) {
        const zone = input.zone;

        // Move the current day's meals to the day they fall on in the new zone.
        // Otherwise they vanish, or wait in tomorrow. Days already finished in the
        // old zone keep theirs, even when one becomes the current day again.
        const { results } = await db
          .prepare(
            "SELECT id,day,eaten FROM entries WHERE user_id=? AND day>=?",
          )
          .bind(userId, localDay(now, who.zone))
          .all<{ id: string; day: string; eaten: string }>();
        const moves = results.flatMap((row) => {
          const next = localDay(new Date(row.eaten), zone);
          return next === row.day ? [] : [{ id: row.id, day: next }];
        });
        // Entries are never hard-deleted and eaten is immutable. An intervening
        // insert changes the count. Only change anything if this batch wins the zone.
        const unchanged =
          "users WHERE id=?1 AND zone=?2 AND (SELECT COUNT(*) FROM entries WHERE user_id=?1 AND day>=?3)=?4";
        const old = [
          userId,
          who.zone,
          localDay(now, who.zone),
          results.length,
        ] as const;
        queries.unshift(
          // Activity was counted for the old zone's day. The phone sends it again.
          db
            .prepare(
              `UPDATE settings SET activity_day=NULL,activity_moving=NULL,activity_other=NULL WHERE user_id=?1 AND EXISTS(SELECT 1 FROM ${unchanged})`,
            )
            .bind(...old),
          db
            .prepare(
              `UPDATE users SET zone=?5, first_name=CASE WHEN ?6 THEN ?7 ELSE first_name END, last_name=CASE WHEN ?8 THEN ?9 ELSE last_name END WHERE id IN (SELECT id FROM ${unchanged})`,
            )
            .bind(
              ...old,
              zone,
              +(input.firstName !== undefined),
              input.firstName ?? null,
              +(input.lastName !== undefined),
              input.lastName ?? null,
            ),
          // The day keeps this from reading every meal the person ever logged.
          db
            .prepare(
              "UPDATE entries SET day=json_extract(m.value,'$.day') FROM json_each(?1) m WHERE entries.user_id=?2 AND entries.day>=?3 AND entries.id=json_extract(m.value,'$.id') AND changes()=1",
            )
            .bind(JSON.stringify(moves), userId, localDay(now, who.zone)),
        );
        queries.push(
          // Going west repeats a day, and its meal reminders are due again.
          db
            .prepare(
              "DELETE FROM deliveries WHERE user_id=?1 AND day>?2 AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND zone=?3)",
            )
            .bind(userId, localDay(now, zone), zone),
          // Does nothing unless the new zone was stored.
          keepGoals(db, userId, localDay(now, zone), zone),
        );
      }
      if (queries.length) {
        const done = await db.batch(queries);
        if (changingZone && !done[1].meta.changes)
          throw new Conflict(
            "Diary changed. Refresh and retry your time zone.",
          );
      }
      return read();
    },
    async createKey(raw: unknown, now = Date.now()) {
      const { name, write, days } = keyInput.parse(raw);
      const key = mint(
        env,
        userId,
        "mcp",
        { name, write, expires: days && now + days * DAY },
        now,
      );
      if (!(await key.statement.run()).meta.changes)
        throw new Conflict("Revoke a key before adding another.");
      return { id: key.id, key: key.token };
    },
    // Deleting a session also deletes the widget and Siri credentials issued with it.
    async revoke(raw: unknown) {
      const { id } = accessInput.parse(raw);
      await db.batch([
        db
          .prepare("DELETE FROM credentials WHERE id=? AND user_id=?")
          .bind(id, userId),
        db
          .prepare("DELETE FROM connections WHERE id=? AND user_id=?")
          .bind(id, userId),
      ]);
      return { id, account: await read() };
    },
    async signOut() {
      await db
        .prepare("DELETE FROM credentials WHERE id=? AND user_id=?")
        .bind(who.id, userId)
        .run();
    },
    async remove(raw: unknown) {
      z.strictObject({ confirm: z.literal("delete my account") }).parse(raw);
      // Every other table cascades from users. Apple tokens are queued first so
      // an outage at Apple can't stop someone deleting their diary.
      await db.batch([
        db
          .prepare(
            "INSERT INTO apple_revocations(client_id,token,created_at) SELECT client_id,token,? FROM apple_tokens WHERE user_id=?",
          )
          .bind(Date.now(), userId),
        db.prepare("DELETE FROM users WHERE id=?").bind(userId),
      ]);
    },
  };
}
export async function flushRevocations(env: AccountEnv, now = Date.now()) {
  const expired = await env.DB.prepare(
    "DELETE FROM apple_revocations WHERE created_at<?",
  )
    .bind(now - 30 * DAY)
    .run();
  if (expired.meta.changes) console.warn("Apple revocation abandoned");
  const { results } = await env.DB.prepare(
    "SELECT id,client_id,token FROM apple_revocations ORDER BY tried_at,id LIMIT 10",
  )
    .bind()
    .all<{ id: number; client_id: string; token: string }>();
  for (const row of results) {
    let done = false;
    try {
      done = await revokeToken(
        env,
        row.client_id,
        decrypt(env, row.token, row.client_id),
      );
    } catch {
      console.warn("Apple revocation token unreadable or Apple unreachable");
    }
    await env.DB.prepare(
      done
        ? "DELETE FROM apple_revocations WHERE id=?1 AND ?2=?2"
        : "UPDATE apple_revocations SET tried_at=?2 WHERE id=?1",
    )
      .bind(row.id, now)
      .run();
  }
}
const sealedNow = (env: AccountEnv) => version(env.ENCRYPTION_KEY) + ".%";
// Active credentials and invitations still requiring a previous hash key.
export async function oldHashes(env: AccountEnv, now = Date.now()) {
  return env.DB.prepare(
    "SELECT (SELECT count(*) FROM credentials WHERE key_version!=?1 AND (expires_at IS NULL OR expires_at>?2) AND (kind='mcp' OR used_at>?3)) + (SELECT count(*) FROM invites WHERE key_version!=?1 AND expires_at>?2 AND uses_left>0) AS n",
  )
    .bind(version(env.HASH_KEY), now, now - 180 * DAY)
    .first<number>("n");
}
export async function unsealed(env: AccountEnv) {
  const { results } = await env.DB.prepare(
    "SELECT (SELECT count(*) FROM apple_tokens WHERE token NOT LIKE ?1) + (SELECT count(*) FROM apple_revocations WHERE token NOT LIKE ?1) AS n",
  )
    .bind(sealedNow(env))
    .all<{ n: number }>();
  return results[0].n;
}
// After ENCRYPTION_KEY changes, moves stored Apple tokens to the new key so the
// previous one can be removed. Nobody has to sign in again.
export async function reseal(env: AccountEnv) {
  if (!env.ENCRYPTION_KEY_PREVIOUS) return;
  for (const table of ["apple_tokens", "apple_revocations"]) {
    const { results } = await env.DB.prepare(
      `SELECT rowid AS id,client_id,token FROM ${table} WHERE token NOT LIKE ? LIMIT 200`,
    )
      .bind(sealedNow(env))
      .all<{ id: number; client_id: string; token: string }>();
    const moves = [];
    for (const row of results)
      try {
        const text = decrypt(env, row.token, row.client_id);
        moves.push(
          env.DB.prepare(
            // A sign-in may have replaced it meanwhile.
            `UPDATE ${table} SET token=? WHERE rowid=? AND token=?`,
          ).bind(encrypt(env, text, row.client_id), row.id, row.token),
        );
      } catch {
        console.warn("Apple token needs an encryption key that is gone");
      }
    if (moves.length) await env.DB.batch(moves);
  }
}
export async function cleanUp(env: AccountEnv, now: number) {
  const run = (q: string, ...args: unknown[]) =>
    env.DB.prepare(q).bind(...args);
  await env.DB.batch([
    run("DELETE FROM attempts WHERE hour<?", Math.floor(now / HOUR)),
    run(
      "DELETE FROM invites WHERE expires_at<? OR uses_left=0",
      now - 30 * DAY,
    ),
    run("DELETE FROM credentials WHERE expires_at<?", now - 30 * DAY),
    run(
      "DELETE FROM credentials WHERE kind='session' AND used_at<?1 AND NOT EXISTS(SELECT 1 FROM credentials child WHERE child.parent=credentials.id AND child.used_at>=?1)",
      now - 180 * DAY,
    ),
    // Its access ended after CONNECTION_LIFE, so an unused connection is already dead.
    // One never finished has used_at 0, so its approval date counts instead.
    run(
      "DELETE FROM connections WHERE used_at<?1 AND created_at<?1",
      now - 45 * DAY,
    ),
    // Two days covers every time zone's current day.
    run(
      "DELETE FROM deliveries WHERE day<?",
      new Date(now - 2 * DAY).toISOString().slice(0, 10),
    ),
  ]);
  await reseal(env);
  await flushRevocations(env, now);
}
export function invites(env: AccountEnv) {
  const { DB: db } = env;
  return {
    async create(raw: unknown, now = Date.now()) {
      const { uses, days } = inviteInput.parse(raw);
      // 80 random bits in an alphabet without lookalikes.
      const alphabet = "ABCDEFGHJKMNPQRSTVWXYZ0123456789";
      const code = [...randomBytes(16)].map((b) => alphabet[b % 32]).join("");
      const made = hash(env, "invite", code);
      const id = crypto.randomUUID();
      const expiresAt = now + days * DAY;
      await db
        .prepare(
          "INSERT INTO invites(id,hash,key_version,uses_left,created_at,expires_at) VALUES(?,?,?,?,?,?)",
        )
        .bind(id, made.hash, made.version, uses, now, expiresAt)
        .run();
      return { id, code: code.match(/.{4}/g)!.join("-"), uses, expiresAt };
    },
    async list() {
      return (
        await db
          .prepare(
            "SELECT id,uses_left AS usesLeft,created_at AS createdAt,expires_at AS expiresAt FROM invites ORDER BY created_at",
          )
          .bind()
          .all()
      ).results;
    },
    async revoke(raw: unknown) {
      const { id } = accessInput.parse(raw);
      const gone = await db
        .prepare("DELETE FROM invites WHERE id=?")
        .bind(id)
        .run();
      if (!gone.meta.changes)
        throw new Denied("No invite has that id.", 404, "not_found");
    },
  };
}
