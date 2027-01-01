import { createHash } from "node:crypto";
import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import { bundle, type AppleEnv } from "./apple.ts";
import { localDay } from "./diary.ts";
import { reminderTime } from "./slots.ts";

export type PushEnv = Pick<AppleEnv, "APPLE_BUNDLE_ID"> & {
  DB: D1Database;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_ENVIRONMENT?: string;
};
export const pushToken = z.string().regex(/^(?:[0-9a-f]{2}){16,128}$/);
const device = z
  .object({ installation: z.uuid(), token: pushToken.nullable() })
  .strict();
export function configured(env: PushEnv) {
  return !!(
    env.APNS_KEY_ID &&
    env.APNS_TEAM_ID &&
    env.APNS_PRIVATE_KEY &&
    ["production", "sandbox"].includes(env.APNS_ENVIRONMENT ?? "")
  );
}
export async function register(
  env: PushEnv,
  who: { id: string; userId: string },
  input: unknown,
) {
  const { installation, token } = device.parse(input);
  if (!token) {
    await env.DB.prepare(
      "DELETE FROM devices WHERE installation=? AND user_id=?",
    )
      .bind(installation, who.userId)
      .run();
    return true;
  }
  if (!configured(env)) return false;
  // One transaction, so phones registering together can't pass the limit.
  await env.DB.batch([
    // Keep a person's ten newest phones, so nobody can fill the shared reminder run.
    env.DB.prepare(
      "DELETE FROM devices WHERE user_id=?1 AND installation!=?2 AND rowid NOT IN (SELECT rowid FROM devices WHERE user_id=?1 AND installation!=?2 ORDER BY rowid DESC LIMIT 9)",
    ).bind(who.userId, installation),
    // Tokens can move on reinstall or to another account. Keep one destination per
    // installation and token, tied to the session so signing out stops alerts.
    env.DB.prepare(
      "INSERT OR REPLACE INTO devices(installation,token,user_id,session_id) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM devices WHERE installation=?1 AND token=?2 AND session_id=?4)",
    ).bind(installation, token, who.userId, who.id),
  ]);
  return true;
}

let cached:
  { key: string; team: string; expires: number; jwt: string } | undefined;
async function bearer(env: PushEnv) {
  const key = env.APNS_KEY_ID!,
    team = env.APNS_TEAM_ID!;
  const now = Math.floor(Date.now() / 1000);
  if (
    cached &&
    cached.key === key &&
    cached.team === team &&
    cached.expires > now
  )
    return cached.jwt;
  const pk = await importPKCS8(
    env.APNS_PRIVATE_KEY!.replaceAll("\\n", "\n"),
    "ES256",
  );
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: key })
    .setIssuer(team)
    .setIssuedAt(now)
    .sign(pk);
  cached = { key, team, expires: now + 2700, jwt };
  return jwt;
}
type Delivery = { token: string; name: string; slot: string; day: string };
// A notification already in transit can arrive after another person signs in.
export function reminderPayload(day: string, slot: string) {
  return {
    todayReminder: createHash("sha256")
      .update(day + "/" + slot)
      .digest("base64"),
    aps: {
      alert: { title: "nackly", body: "Open nackly to check your diary." },
      sound: "default",
    },
  };
}
export async function post(
  env: PushEnv,
  token: string,
  options: {
    type: string;
    topic?: string;
    expiration: number;
    collapse?: string;
  },
  payload: object,
) {
  const host =
    env.APNS_ENVIRONMENT === "sandbox"
      ? "api.sandbox.push.apple.com"
      : "api.push.apple.com";
  const response = await fetch("https://" + host + "/3/device/" + token, {
    method: "POST",
    redirect: "manual", // Workers has no "error" mode. A 3xx is not ok.
    signal: AbortSignal.timeout(8000),
    headers: {
      authorization: "bearer " + (await bearer(env)),
      "apns-topic": bundle(env) + (options.topic ?? ""),
      "apns-push-type": options.type,
      "apns-expiration": String(options.expiration),
      ...(options.collapse ? { "apns-collapse-id": options.collapse } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (options.type === "widgets" && !response.ok) {
    // Only fixed labels leave this function, never Apple's body or the token.
    const known = [
      "BadDeviceToken",
      "DeviceTokenNotForTopic",
      "BadTopic",
      "TopicDisallowed",
      "InvalidProviderToken",
      "ExpiredProviderToken",
      "BadPriority",
      "InvalidPushType",
      "Unregistered",
      "TooManyRequests",
    ];
    const body = await response.json<{ reason?: string }>().catch(() => null);
    const label = known.find((reason) => reason === body?.reason);
    console.warn("Widget APNs rejection", label ?? "other", response.status);
  } else await response.body?.cancel();
  return response.status;
}
function send(env: PushEnv, { token, slot, day }: Delivery) {
  const payload = reminderPayload(day, slot);
  return post(
    env,
    token,
    { type: "alert", expiration: 0, collapse: payload.todayReminder },
    payload,
  );
}
export async function dispatch(env: PushEnv, now: Date, deliver = send) {
  if (!configured(env)) return;
  const db = env.DB;
  const minutes = (value: string) => {
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
  };
  const { results } = await db
    .prepare(
      "SELECT s.user_id,s.id,s.name,s.time,s.remind_at,s.revision,u.zone,d.installation,d.token FROM slots s JOIN users u ON u.id=s.user_id JOIN devices d ON d.user_id=s.user_id WHERE s.remind=1",
    )
    .bind()
    .all<{
      user_id: string;
      id: string;
      name: string;
      time: string;
      remind_at: string | null;
      revision: number;
      zone: string;
      installation: string;
      token: string;
    }>();
  const clocks = new Map<string, string>();
  const due = results.flatMap((s) => {
    let clock = clocks.get(s.zone);
    if (!clock) {
      clock = new Intl.DateTimeFormat("en-GB", {
        timeZone: s.zone,
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
      }).format(now);
      clocks.set(s.zone, clock);
    }
    const age = minutes(clock) - minutes(reminderTime(s.time, s.remind_at));
    return age < 0 || age >= 5 ? [] : [{ ...s, day: localDay(now, s.zone) }];
  });
  if (!due.length) return;
  // Later minutes of the window skip what the first one already claimed.
  const claimed = await db
    .prepare(
      "SELECT day,user_id,slot,installation FROM deliveries WHERE day IN (SELECT value FROM json_each(?))",
    )
    .bind(JSON.stringify([...new Set(due.map((s) => s.day))]))
    .all<{
      day: string;
      user_id: string;
      slot: string;
      installation: string;
    }>();
  const key = (...parts: string[]) => parts.join("/");
  const done = new Set(
    claimed.results.map((c) => key(c.day, c.user_id, c.slot, c.installation)),
  );
  for (const s of due) {
    const { day, installation, token } = s;
    if (done.has(key(day, s.user_id, s.id, installation))) continue;
    // One person's failure must not stop everyone after them.
    try {
      // Recheck attribution and subscription in the same statement as the daily claim.
      const claim = await db
        .prepare(
          `INSERT OR IGNORE INTO deliveries(user_id,day,slot,installation)
    SELECT ?1,?2,?3,?4 WHERE EXISTS (SELECT 1 FROM devices WHERE installation=?4 AND token=?5 AND user_id=?1)
    AND EXISTS (SELECT 1 FROM slots WHERE user_id=?1 AND id=?3 AND remind=1 AND revision=?6)
    AND NOT EXISTS (SELECT 1 FROM entries WHERE user_id=?1 AND slot_id=?3 AND day=?2 AND deleted=0)`,
        )
        .bind(s.user_id, day, s.id, installation, token, s.revision)
        .run();
      if (!claim.meta.changes) continue;
      let status = 503;
      try {
        if (
          !(await db
            .prepare(
              "SELECT 1 AS ok FROM devices WHERE user_id=? AND installation=? AND token=?",
            )
            .bind(s.user_id, installation, token)
            .first("ok"))
        )
          continue;
        status = await deliver(env, { token, name: s.name, slot: s.id, day });
      } catch {}
      if (status === 410)
        await db
          .prepare("DELETE FROM devices WHERE installation=? AND token=?")
          .bind(installation, token)
          .run();
      if (status === 429 || status >= 500)
        await db
          .prepare(
            "DELETE FROM deliveries WHERE user_id=? AND day=? AND slot=? AND installation=?",
          )
          .bind(s.user_id, day, s.id, installation)
          .run();
      if (status !== 200) console.warn("Meal reminder delivery failed", status);
    } catch {
      console.warn("Meal reminder skipped");
    }
  }
}
