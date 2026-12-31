// Tokens exist only with the person or their device. D1 holds keyed hashes, and
// ciphertext for the one value (Apple's refresh token) that must be read back.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
export type VaultEnv = {
  DB: D1Database;
  HASH_KEY: string;
  HASH_KEY_PREVIOUS?: string;
  ENCRYPTION_KEY: string;
  ENCRYPTION_KEY_PREVIOUS?: string;
};
export type Kind =
  "session" | "widget" | "targets" | "log" | "favorite" | "mcp";
export type Principal = {
  parent?: string;
  id: string;
  kind: Kind;
  userId: string;
  zone: string;
  write: boolean;
};
const HOUR = 3600000;
// A phone or widget that has not called in this long must sign in again.
export const IDLE = 180 * 24 * HOUR;
export const strong = (key: unknown): key is string =>
  typeof key === "string" && key.length >= 32;
export function matches(key: unknown, value: unknown) {
  if (!strong(key) || typeof value !== "string" || !value) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(key), digest(value));
}
// Identifies which server key made a value, without a second setting to keep in step.
export const version = (key: string) =>
  createHash("sha256")
    .update("version:" + key)
    .digest("hex")
    .slice(0, 8);
const hmac = (key: string, purpose: string, value: string) =>
  createHmac("sha256", key)
    .update(purpose + ":" + value)
    .digest("hex");
export function hash(env: VaultEnv, purpose: string, value: string) {
  if (!strong(env.HASH_KEY)) throw new Error("Hashing key missing");
  return {
    hash: hmac(env.HASH_KEY, purpose, value),
    version: version(env.HASH_KEY),
  };
}
// During rotation, values made with the previous key are still recognized.
export function candidates(env: VaultEnv, purpose: string, value: string) {
  const current = hash(env, purpose, value).hash;
  return [
    current,
    strong(env.HASH_KEY_PREVIOUS)
      ? hmac(env.HASH_KEY_PREVIOUS, purpose, value)
      : current,
  ] as const;
}
const aes = (key: string) =>
  Buffer.from(hkdfSync("sha256", key, "", "today:apple-token", 32));
export function encrypt(env: VaultEnv, text: string, context: string) {
  if (!strong(env.ENCRYPTION_KEY)) throw new Error("Encryption key missing");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aes(env.ENCRYPTION_KEY), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [version(env.ENCRYPTION_KEY), iv, body, cipher.getAuthTag()]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}
export function decrypt(env: VaultEnv, sealed: string, context: string) {
  const [made, iv, body, tag] = sealed.split(".");
  const key = [env.ENCRYPTION_KEY, env.ENCRYPTION_KEY_PREVIOUS].find(
    (k) => strong(k) && version(k) === made,
  );
  if (!key) throw new Error("Unknown encryption key");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    aes(key),
    Buffer.from(iv, "base64url"),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
export function mint(
  env: VaultEnv,
  userId: string,
  kind: Kind,
  options: {
    name: string;
    write: boolean;
    parent?: string;
    expires?: number | null;
  },
  now = Date.now(),
) {
  const id = crypto.randomUUID();
  const token = `today_${kind}_${randomBytes(32).toString("base64url")}`;
  const made = hash(env, kind, token);
  // The per-user cap on keys is checked in the same statement as the insert.
  const statement = env.DB.prepare(
    "INSERT INTO credentials(id,user_id,parent,kind,hash,key_version,name,can_write,created_at,used_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ?!='mcp' OR (SELECT count(*) FROM credentials WHERE user_id=? AND kind='mcp')<20",
  ).bind(
    id,
    userId,
    options.parent ?? null,
    kind,
    made.hash,
    made.version,
    options.name,
    +options.write,
    now,
    now,
    options.expires ?? null,
    kind,
    userId,
  );
  return { id, token, statement };
}
export function bearer(request: Request) {
  return request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
}
export async function authenticate(
  env: VaultEnv,
  token: string | undefined,
  now = Date.now(),
): Promise<Principal | null> {
  const kind = token?.match(
    /^today_(session|widget|targets|log|favorite|mcp)_[A-Za-z0-9_-]{43}$/,
  )?.[1] as Kind | undefined;
  if (!token || !kind) return null;
  const [current, previous] = candidates(env, kind, token);
  const row = (
    await env.DB.prepare(
      // A phone's key lasts while it or its session is in use.
      "SELECT c.id,c.parent,c.hash,c.user_id,c.can_write,c.used_at,u.zone FROM credentials c JOIN users u ON u.id=c.user_id LEFT JOIN credentials p ON p.id=c.parent AND p.user_id=c.user_id WHERE c.hash IN (?1,?2) AND c.kind=?3 AND (c.expires_at IS NULL OR c.expires_at>?4) AND (c.kind='mcp' OR c.used_at>?5 OR p.used_at>?5)",
    )
      .bind(current, previous, kind, now, now - IDLE)
      .all<{
        id: string;
        parent: string | null;
        hash: string;
        user_id: string;
        can_write: number;
        used_at: number;
        zone: string;
      }>()
  ).results[0];
  if (!row) return null;
  // Hourly precision keeps this to one write an hour, and moves old hashes to the new key.
  if (row.used_at < now - HOUR || row.hash !== current)
    try {
      await env.DB.prepare(
        "UPDATE credentials SET used_at=?,hash=?,key_version=? WHERE id=?",
      )
        .bind(now, current, version(env.HASH_KEY), row.id)
        .run();
    } catch {} // Bookkeeping. It is retried on the next request.
  return {
    id: row.id,
    ...(row.parent ? { parent: row.parent } : {}),
    kind,
    userId: row.user_id,
    zone: row.zone,
    write: !!row.can_write,
  };
}
