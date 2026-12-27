import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import { localDay } from "./diary.ts";
import { reminderTime } from "./slots.ts";

export type PushEnv = {
  DB: D1Database;
  ZONE: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_ENVIRONMENT?: string;
};
const device = z
  .object({
    installation: z.uuid(),
    token: z
      .string()
      .regex(/^(?:[0-9a-f]{2}){16,128}$/)
      .nullable(),
  })
  .strict();
export function configured(env: PushEnv) {
  return !!(
    env.APNS_KEY_ID &&
    env.APNS_TEAM_ID &&
    env.APNS_PRIVATE_KEY &&
    ["production", "sandbox"].includes(env.APNS_ENVIRONMENT ?? "")
  );
}
export async function register(env: PushEnv, input: unknown) {
  const { installation, token } = device.parse(input);
  if (!token) {
    await env.DB.prepare("DELETE FROM push_devices WHERE installation=?")
      .bind(installation)
      .run();
    return true;
  }
  if (!configured(env)) return false;
  // Tokens can move on reinstall. Keep one destination per installation and token.
  await env.DB.prepare(
    "INSERT OR REPLACE INTO push_devices(installation,token) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM push_devices WHERE installation=? AND token=?)",
  )
    .bind(installation, token, installation, token)
    .run();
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
async function send(env: PushEnv, { token, name, slot, day }: Delivery) {
  const host =
    env.APNS_ENVIRONMENT === "sandbox"
      ? "api.sandbox.push.apple.com"
      : "api.push.apple.com";
  const response = await fetch("https://" + host + "/3/device/" + token, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      authorization: "bearer " + (await bearer(env)),
      "apns-topic": "com.alexanderjthomas.today",
      "apns-push-type": "alert",
      "apns-expiration": "0",
      "apns-collapse-id": day + "-" + slot,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      todayReminder: { day, slot },
      aps: {
        alert: { title: "Today", body: "You haven’t logged " + name + " yet." },
        sound: "default",
      },
    }),
  });
  await response.body?.cancel();
  return response.status;
}
export async function dispatch(env: PushEnv, now: Date, deliver = send) {
  if (!configured(env)) return;
  const db = env.DB,
    day = localDay(now, env.ZONE);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: env.ZONE,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  const minutes = (value: string) => {
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
  };
  const slots = await db
    .prepare(
      "SELECT id,name,time,remind_at,revision FROM meal_slots WHERE remind=1",
    )
    .bind()
    .all<{
      id: string;
      name: string;
      time: string;
      remind_at: string | null;
      revision: number;
    }>();
  for (const s of slots.results) {
    const age = minutes(clock) - minutes(reminderTime(s.time, s.remind_at));
    if (age < 0 || age >= 5) continue;
    const devices = await db
      .prepare("SELECT installation,token FROM push_devices")
      .bind()
      .all<{ installation: string; token: string }>();
    for (const { installation, token } of devices.results) {
      // Recheck attribution and subscription in the same statement as the daily claim.
      const claim = await db
        .prepare(
          `INSERT OR IGNORE INTO push_deliveries(day,slot,installation)
    SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM push_devices WHERE installation=? AND token=?)
    AND EXISTS (SELECT 1 FROM meal_slots WHERE id=? AND remind=1 AND revision=?)
    AND NOT EXISTS (SELECT 1 FROM meals WHERE slot_id=? AND day=? AND deleted=0)`,
        )
        .bind(
          day,
          s.id,
          installation,
          installation,
          token,
          s.id,
          s.revision,
          s.id,
          day,
        )
        .run();
      if (!claim.meta.changes) continue;
      let status = 503;
      try {
        status = await deliver(env, { token, name: s.name, slot: s.id, day });
      } catch {}
      if (status === 410)
        await db
          .prepare("DELETE FROM push_devices WHERE installation=? AND token=?")
          .bind(installation, token)
          .run();
      if (status === 429 || status >= 500)
        await db
          .prepare(
            "DELETE FROM push_deliveries WHERE day=? AND slot=? AND installation=?",
          )
          .bind(day, s.id, installation)
          .run();
      if (status !== 200) console.warn("Meal reminder delivery failed", status);
    }
  }
  if (clock === "00:00")
    await db.prepare("DELETE FROM push_deliveries WHERE day<?").bind(day).run();
}
