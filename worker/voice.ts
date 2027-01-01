import { z } from "zod";
import { asShown } from "../mobile/activity.ts";
import { Conflict, diary, schemas, storedExtras } from "./diary.ts";
import { decode, values } from "./nutrients.ts";

// Private iPhone transport. These credentials cannot invoke general diary actions.
export const voiceRoutes = {
  voice_menu: "log",
  voice_log: "log",
  voice_favorite: "favorite",
  voice_both: "favorite",
} as const;
type Route = keyof typeof voiceRoutes;
export function voiceRoute(name: string): name is Route {
  return Object.hasOwn(voiceRoutes, name);
}
const name = schemas.remove_saved.shape.name;
const food = schemas.save_meal.omit({
  name: true,
  protein: true,
  portion: true,
});
const ref = z.strictObject({
  name,
  version: z.string().regex(/^[a-f0-9]{64}$/),
});
const day = z.iso.date();
const entry = schemas.log_saved
  .omit({ name: true, eaten: true })
  .extend({ day });
const log = z.union([entry.extend({ saved: ref }), entry.extend({ food })]);
const edit = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name, food, day }),
  z.strictObject({ action: z.literal("replace"), saved: ref, name, food, day }),
  z.strictObject({ action: z.literal("remove"), saved: ref, day }),
]);
const both = entry.extend({ action: z.literal("both"), name, food });

export function voice(db: D1Database, store: ReturnType<typeof diary>) {
  const sql = (q: string, ...args: unknown[]) => db.prepare(q).bind(...args);
  async function menu() {
    const [saved, slots] = await db.batch<{
      name: string;
      food: string;
      version: string;
    }>([
      sql(
        "SELECT name,food,version FROM regulars WHERE user_id=? ORDER BY name LIMIT 100",
        store.user,
      ),
      sql(
        "SELECT id,name FROM slots WHERE user_id=? ORDER BY time,name LIMIT 12",
        store.user,
      ),
    ]);
    return {
      day: store.day,
      slots: slots.results,
      favorites: saved.results.flatMap(({ name, food: raw, version }) => {
        try {
          const stored = JSON.parse(raw);
          const item = schemas.save_meal.strip().parse({ ...stored, name });
          // Siri reads this back, so the phone sends it as an explicit choice.
          const slot = slots.results.find(
            (s) => "id" in s && s.id === stored.slotId,
          );
          const { description, serving, calories, estimated, nutrients } =
            decode(item);
          return [
            {
              name,
              version,
              ...(stored.items ? { several: true } : {}),
              ...(slot ? { slotId: stored.slotId as string } : {}),
              food: { description, serving, calories, estimated, nutrients },
            },
          ];
        } catch {
          return [];
        }
      }),
    };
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
      let result;
      const base = { id: cmd.id, slotId: cmd.slotId };
      if ("saved" in cmd) {
        result = await store.apply(
          "log_saved",
          { ...base, name: cmd.saved.name },
          cmd.saved.version,
        );
      } else {
        result = await store.apply("log_meal", {
          ...base,
          ...cmd.food,
          ...("name" in cmd ? { favorite: cmd.name } : {}),
        });
      }
      if (!("entries" in result)) throw new Error();
      // A replay acknowledges the original request even after reattribution. One
      // food still in the slot is enough to confirm it.
      const { logged = [] } = result as {
        logged?: { slotId: string | null }[];
      };
      const inSlot =
        !!cmd.slotId && logged.some((e) => e.slotId === cmd.slotId);
      return {
        ...asShown(result),
        hasEntries: result.entries.length > 0,
        confirmedSlotId: inSlot ? cmd.slotId : null,
      };
    }

    const data =
      "food" in cmd
        ? JSON.stringify({ ...cmd.food, nutrients: values(cmd.food) })
        : null;
    // Siri shows several foods as one combined portion. Renaming is safe, but
    // saving that portion would erase the separate foods.
    let keepFoods = false;
    if (cmd.action === "replace") {
      const raw = await sql(
        "SELECT food FROM regulars WHERE user_id=? AND name=? COLLATE BINARY AND version=?",
        store.user,
        cmd.saved.name,
        cmd.saved.version,
      ).first<string>("food");
      const stored = JSON.parse(raw ?? "{}");
      if (stored.items) {
        const portion = (f: typeof cmd.food) =>
          JSON.stringify([
            f.description,
            f.serving,
            f.calories,
            f.estimated,
            values(f),
          ]);
        if (portion(stored) !== portion(cmd.food))
          throw new Conflict(
            "This regular has several foods. Change them in a conversation.",
          );
        keepFoods = true;
      }
    }
    // Compare the exact reviewed row inside the write. Renames never replace a neighbor.
    const change =
      cmd.action === "remove"
        ? sql(
            "DELETE FROM regulars WHERE user_id=? AND name=? COLLATE BINARY AND version=?",
            store.user,
            cmd.saved.name,
            cmd.saved.version,
          )
        : cmd.action === "create"
          ? sql(
              "INSERT OR IGNORE INTO regulars(user_id,name,food) SELECT ?1,?2,?3 WHERE (SELECT count(*) FROM regulars WHERE user_id=?1)<100",
              store.user,
              cmd.name,
              data,
            )
          : sql(
              `UPDATE OR IGNORE regulars SET name=?2,food=${keepFoods ? "food" : `json_patch(?3,${storedExtras})`} WHERE user_id=?1 AND name=?4 COLLATE BINARY AND version=?5`,
              store.user,
              cmd.name,
              data,
              cmd.saved.name,
              cmd.saved.version,
            );
    if (!(await change.run()).meta.changes)
      throw new Conflict("Review the favorite, name and available space.");
    return { ok: true };
  }
  return run;
}
