import { createHash } from "node:crypto";
import { z } from "zod";
import { Conflict, diary, schemas } from "./diary.ts";
import { decode, values } from "./nutrients.ts";
import { matches, validOwnerKey } from "./credentials.mjs";

// Private iPhone transport. These credentials cannot invoke general diary actions.
export const voiceRoutes = {
  voice_menu: "voice-log",
  voice_log: "voice-log",
  voice_favorite: "voice-favorite",
  voice_both: "both",
} as const;
type Route = keyof typeof voiceRoutes;
export function voiceRoute(name: string): name is Route {
  return Object.hasOwn(voiceRoutes, name);
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function voiceToken(route: Route, owner: string): string {
  if (route === "voice_both")
    return (
      voiceToken("voice_favorite", owner) + "." + voiceToken("voice_log", owner)
    );
  return hash(voiceRoutes[route] + ":" + owner);
}
export function voiceAuthorized(
  route: Route,
  owner: string | undefined,
  key?: string,
) {
  return (
    !!owner && validOwnerKey(owner) && matches(voiceToken(route, owner), key)
  );
}
const name = schemas.remove_saved.shape.name;
const food = schemas.save_meal.omit({ name: true, protein: true });
const ref = z.strictObject({
  name,
  version: z.string().regex(/^[a-f0-9]{64}$/),
});
const day = z.iso.date();
const entry = schemas.log_saved.omit({ name: true }).extend({ day });
const log = z.union([entry.extend({ saved: ref }), entry.extend({ food })]);
const edit = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name, food, day }),
  z.strictObject({ action: z.literal("replace"), saved: ref, name, food, day }),
  z.strictObject({ action: z.literal("remove"), saved: ref, day }),
]);
const both = entry.extend({ action: z.literal("both"), name, food });
const stale = () => new Conflict("Favorite changed. Review it again.");
export function voice(db: D1Database, store: ReturnType<typeof diary>) {
  const sql = (q: string, ...args: unknown[]) => db.prepare(q).bind(...args);
  const version = (name: string, raw: string) =>
    hash(JSON.stringify([name, raw]));
  async function menu() {
    const [saved, slots] = await db.batch<{ name: string; food: string }>([
      sql("SELECT name,food FROM saved ORDER BY name LIMIT 100"),
      sql("SELECT id,name FROM meal_slots ORDER BY time,name LIMIT 12"),
    ]);
    return {
      day: store.day,
      slots: slots.results,
      favorites: saved.results.flatMap(({ name, food: raw }) => {
        try {
          const item = schemas.save_meal
            .strip()
            .parse({ ...JSON.parse(raw), name });
          const { description, serving, calories, estimated, nutrients } =
            decode(item);
          return [
            {
              name,
              version: version(name, raw),
              food: { description, serving, calories, estimated, nutrients },
            },
          ];
        } catch {
          return [];
        }
      }),
    };
  }
  async function original(saved: z.infer<typeof ref>) {
    const raw = await sql(
      "SELECT food FROM saved WHERE name=? COLLATE BINARY",
      saved.name,
    ).first<string>("food");
    if (!raw || version(saved.name, raw) !== saved.version) throw stale();
    return raw;
  }
  async function run(route: Route, input: unknown) {
    if (route === "voice_menu") {
      z.strictObject({}).parse(input);
      return menu();
    }
    const cmd =
      route === "voice_log"
        ? log.parse(input)
        : route === "voice_both"
          ? both.parse(input)
          : edit.parse(input);
    if (cmd.day !== store.day)
      throw new Conflict("Diary day changed. Review the meal again.");
    if ("id" in cmd) {
      const base = { id: cmd.id, slotId: cmd.slotId };
      if ("saved" in cmd) {
        const raw = await original(cmd.saved);
        await store.apply("log_saved", { ...base, name: cmd.saved.name }, raw);
      } else {
        await store.apply("log_meal", {
          ...base,
          ...cmd.food,
          ...("name" in cmd ? { favorite: cmd.name } : {}),
        });
      }
      return store.totals();
    }
    const raw = "saved" in cmd ? await original(cmd.saved) : null;
    const data =
      "food" in cmd
        ? JSON.stringify({ ...cmd.food, nutrients: values(cmd.food) })
        : null;
    // Compare the exact reviewed row inside the write. Renames never replace a neighbor.
    const change =
      cmd.action === "remove"
        ? sql(
            "DELETE FROM saved WHERE name=? COLLATE BINARY AND food=?",
            cmd.saved.name,
            raw,
          )
        : cmd.action === "create"
          ? sql(
              "INSERT OR IGNORE INTO saved(name,food) SELECT ?,? WHERE (SELECT count(*) FROM saved)<100",
              cmd.name,
              data,
            )
          : sql(
              "UPDATE OR IGNORE saved SET name=?,food=? WHERE name=? COLLATE BINARY AND food=?",
              cmd.name,
              data,
              cmd.saved.name,
              raw,
            );
    if (!(await change.run()).meta.changes)
      throw new Conflict("Review the favorite, name and available space.");
    return { ok: true };
  }
  return run;
}
