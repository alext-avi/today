import {
  convert,
  decode,
  ideas,
  mode,
  nutrients,
  removeTarget,
  setTarget,
  summarizeTargets,
  targetSchema,
  values,
} from "./nutrients.ts";
import { catalog, status, type Direction } from "../mobile/nutrients.ts";
import {
  clockTime,
  slotId,
  saveSlot,
  removeSlot,
  save as saveMealSlot,
  summarize,
} from "./slots.ts";
import { z } from "zod";
const label = z.string().trim().min(1).max(160);
const id = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const food = z
  .object({
    description: label,
    serving: label,
    calories: z.int().min(0).max(50000),
    protein: z.number().min(0).max(1000000).multipleOf(0.001).optional(),
    nutrients: nutrients.optional(),
    estimated: z.boolean(),
  })
  .strict();
const existing = z.object({ id, revision: z.int().positive() });
export const schemas = {
  save_slot: saveSlot,
  remove_slot: removeSlot,
  attribute_meal: existing.extend({ slotId: slotId.nullable() }).strict(),
  get_today: z.object({}).strict(),
  set_target: setTarget,
  remove_target: removeTarget,
  set_goals: z
    .object({
      wake: clockTime.optional(),
      sleep: clockTime.optional(),
      calories: z.int().positive().max(50000),
      protein: z.number().positive().max(5000).multipleOf(0.001).optional(),
      calorieDirection: mode.optional(),
      targets: z
        .array(targetSchema)
        .max(Object.keys(catalog).length)
        .optional(),
    })
    .strict(),
  log_meal: food.extend({
    slotId: slotId.nullish(),
    favorite: label.optional(),
    id: id.describe(
      "Fresh unique request ID. Reuse only when retrying the same log.",
    ),
    eaten: z.iso.datetime({ offset: true }).optional(),
  }),
  update_meal: existing
    .extend({
      ...food.shape,
      slotId: slotId.nullish(),
      favorite: label.optional(),
    })
    .strict(),
  remove_meal: existing.strict(),
  save_meal: food.extend({ name: label }),
  remove_saved: z.object({ name: label }).strict(),
  save_pantry: food.extend({ name: label, available: z.boolean() }),
  remove_pantry: z.object({ name: label }).strict(),
  suggest_pantry: z
    .object({
      maxCalories: z.int().positive().optional(),
      minimums: nutrients.optional(),
      maximums: nutrients.optional(),
      minProtein: z.number().nonnegative().optional(),
    })
    .strict(),
  log_saved: z.object({ name: label, id, slotId: slotId.nullish() }).strict(),
};
export type Action = keyof typeof schemas;
export class Conflict extends Error {}
export function localDay(date: Date, zone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
const fields =
  "id,eaten,description,serving,calories,protein,nutrients,estimated,revision";
type Meal = Omit<z.infer<typeof schemas.update_meal>, "nutrients"> & {
  eaten: string;
  nutrients: string | null;
};
function library(rows: Record<string, unknown>[], pantry: boolean) {
  return rows.flatMap((r) => {
    try {
      const parsed = (pantry ? schemas.save_pantry : schemas.save_meal).parse({
        ...JSON.parse(String(r.food)),
        name: r.name,
      });
      return [
        {
          ...decode(parsed),
          available: "available" in parsed ? !!parsed.available : true,
        },
      ];
    } catch {
      return [];
    }
  });
}
// Keep the pre-migration serialization for protein-only retries.
function originalRequest(
  input: z.infer<typeof schemas.log_meal> | z.infer<typeof schemas.log_saved>,
) {
  if ("name" in input) return JSON.stringify(input);
  const map = values(input);
  return JSON.stringify(
    schemas.log_meal.parse({
      ...input,
      protein: map.protein,
      nutrients: Object.keys(map).some((k) => k !== "protein")
        ? map
        : undefined,
    }),
  );
}
export function diary(db: D1Database, zone: string, now = new Date()) {
  const day = localDay(now, zone);
  const sql = (q: string, ...values: unknown[]) =>
    db.prepare(q).bind(...values);
  // D1 runs the batch in one transaction. Only a successful diary mutation
  // can create a regular. Replays and stale revisions change zero rows.
  const favoriteGuard =
    "NOT EXISTS (SELECT 1 FROM saved WHERE name=?) AND (SELECT count(*) FROM saved)<100";
  async function writeMeal(
    statement: D1PreparedStatement,
    favorite: string | undefined,
    item: z.infer<typeof food> | null,
  ) {
    if (!favorite) return statement.run();
    if (!item) throw new Conflict("Missing food");
    const regular = food.parse({
      description: item.description,
      serving: item.serving,
      calories: item.calories,
      nutrients: values(item),
      estimated: item.estimated,
    });
    const [result] = await db.batch([
      statement,
      sql(
        "INSERT INTO saved(name,food) SELECT ?,? WHERE changes()=1",
        favorite,
        JSON.stringify(regular),
      ),
    ]);
    return result;
  }
  async function today() {
    const [goals, meals, saved, frequent, pantryRows, slotRows, targetRows] =
      await db.batch<Record<string, unknown>>([
        sql(
          "SELECT calories,coalesce((SELECT amount FROM targets WHERE key='protein'),0) AS protein,coalesce((SELECT direction FROM calorie_mode WHERE id=1),'max') AS calorieDirection,coalesce(wake,'07:00') AS wake,coalesce(sleep,'23:00') AS sleep FROM goals LEFT JOIN waking_hours USING(id) WHERE id=1",
        ),
        sql(
          "SELECT " +
            fields +
            ",slot_id AS slotId FROM meals WHERE day=? AND deleted=0 ORDER BY eaten,id",
          day,
        ),
        sql("SELECT name,food FROM saved ORDER BY name LIMIT 100"),
        sql(
          "SELECT description,serving,calories,protein,coalesce(nutrients,json_object('protein',protein)) AS nutrients,estimated FROM meals WHERE deleted=0 GROUP BY description,serving,calories,protein,coalesce(nutrients,json_object('protein',protein)),estimated HAVING count(*)>=2 ORDER BY count(*) DESC,max(eaten) DESC LIMIT 5",
        ),
        sql("SELECT name,food FROM pantry ORDER BY name LIMIT 100"),
        sql(
          "SELECT id,name,time,remind,revision,remind_at FROM meal_slots ORDER BY time,name",
        ),
        sql("SELECT key,amount,direction,pinned FROM targets ORDER BY rowid"),
      ]);
    const target = goals.results[0] as
      | {
          calories: number;
          protein: number;
          wake: string;
          sleep: string;
          calorieDirection: Direction;
        }
      | undefined;
    const entries = (meals.results as Meal[]).map((m) => ({
      ...decode(m),
      estimated: !!m.estimated,
    }));
    const calories = entries.reduce((a, b) => a + b.calories, 0),
      protein =
        Math.round(entries.reduce((a, b) => a + b.protein, 0) * 10) / 10;
    const pantry = library(pantryRows.results, true);
    const targets = summarizeTargets(
      targetRows.results,
      entries,
      target ? Math.min(1, calories / target.calories) : null,
    );
    const remaining = target
      ? {
          calories: target.calories - calories,
          protein: Math.round((target.protein - protein) * 10) / 10,
        }
      : null;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
    }).format(now);
    const minutes = (clock: string) =>
      Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
    const elapsed = target
      ? Math.min(
          1,
          Math.max(
            0,
            (minutes(parts) - minutes(target.wake)) /
              (minutes(target.sleep) - minutes(target.wake)),
          ),
        )
      : 0;
    const proteinPace = target
      ? Math.round(
          target.protein * Math.min(1, calories / target.calories) * 10,
        ) / 10
      : 0;
    return {
      catalog,
      targets,
      calorieStatus: target
        ? status(
            target.calorieDirection,
            calories,
            target.calories,
            Math.round(elapsed * target.calories),
            0,
          )
        : null,
      pace: target
        ? {
            calories: Math.round(elapsed * target.calories),
            protein: proteinPace,
            proteinGap: Math.max(
              0,
              Math.round((proteinPace - protein) * 10) / 10,
            ),
          }
        : null,
      day,
      zone,
      asOf: now.toISOString(),
      slots: summarize(slotRows.results, entries, minutes(parts)),
      goals: target
        ? {
            ...target,
            proteinEnabled: targets.some((t) => t.key === "protein"),
          }
        : null,
      calories,
      protein,
      remaining,
      pantry,
      suggestions: ideas(
        pantry,
        remaining,
        targets,
        target?.calorieDirection ?? "max",
      ),
      entries,
      saved: library(saved.results, false).map(
        ({ available, ...item }) => item,
      ),
      frequent: frequent.results.map((r) => ({
        ...decode(r),
        estimated: !!r.estimated,
      })),
    };
  }
  const upsert = (t: z.infer<typeof targetSchema>) =>
    sql(
      "INSERT INTO targets(key,amount,direction,pinned) VALUES(?,?,?,coalesce(?,1)) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount,direction=excluded.direction,pinned=coalesce(?,targets.pinned)",
      t.key,
      t.amount,
      t.direction,
      t.pinned == null ? null : +t.pinned,
      t.pinned == null ? null : +t.pinned,
    );
  const calorieGoal = (n: number) =>
    sql(
      "INSERT INTO goals(id,calories,protein) VALUES(1,?,0) ON CONFLICT(id) DO UPDATE SET calories=excluded.calories",
      n,
    );
  const calorieMode = (direction: Direction) =>
    sql("INSERT OR REPLACE INTO calorie_mode VALUES(1,?)", direction);
  async function apply(action: Action, input: unknown) {
    switch (action) {
      case "get_today":
        schemas.get_today.parse(input);
        break;
      case "save_slot": {
        if (!(await saveMealSlot(db, saveSlot.parse(input))))
          throw new Conflict(
            "Refresh your slots. Use a unique name and up to 12 slots.",
          );
        break;
      }
      case "remove_slot": {
        const { id, revision } = removeSlot.parse(input);
        if (
          !(
            await sql(
              "DELETE FROM meal_slots WHERE id=? AND revision=?",
              id,
              revision,
            ).run()
          ).meta.changes
        )
          throw new Conflict("Slot changed. Refresh before removing.");
        break;
      }
      case "attribute_meal": {
        const f = schemas.attribute_meal.parse(input);
        if (
          !(
            await sql(
              "UPDATE meals SET slot_id=?,revision=revision+1 WHERE id=? AND revision=? AND day=? AND deleted=0 AND (? IS NULL OR EXISTS(SELECT 1 FROM meal_slots WHERE id=?))",
              f.slotId,
              f.id,
              f.revision,
              day,
              f.slotId,
              f.slotId,
            ).run()
          ).meta.changes
        )
          throw new Conflict(
            "Check the slot and refresh the meal before retrying.",
          );
        break;
      }
      case "remove_target": {
        const { key } = removeTarget.parse(input);
        await sql("DELETE FROM targets WHERE key=?", key).run();
        break;
      }
      case "set_target": {
        const t = setTarget.parse(input),
          amount = convert(t);
        if (t.key === "calories")
          await db.batch([calorieGoal(amount), calorieMode(t.direction)]);
        else await upsert({ ...t, key: t.key, amount }).run();
        break;
      }
      case "set_goals": {
        const g = schemas.set_goals.parse(input);
        if ((g.wake || g.sleep) && (!g.wake || !g.sleep || g.wake >= g.sleep))
          throw new Conflict(
            "Use a wake time earlier than bedtime on the same day.",
          );
        const queries = [calorieGoal(g.calories)];
        if (g.calorieDirection) queries.push(calorieMode(g.calorieDirection));
        if (g.targets) {
          if (
            g.protein !== undefined ||
            new Set(g.targets.map((t) => t.key)).size !== g.targets.length
          )
            throw new Conflict("Choose one target per nutrient.");
          queries.push(sql("DELETE FROM targets"), ...g.targets.map(upsert));
        } else if (g.protein !== undefined)
          queries.push(
            upsert({ key: "protein", amount: g.protein, direction: "min" }),
          );
        if (g.wake && g.sleep)
          queries.push(
            sql(
              "INSERT OR REPLACE INTO waking_hours VALUES(1,?,?)",
              g.wake,
              g.sleep,
            ),
          );
        await db.batch(queries);
        break;
      }
      case "suggest_pantry": {
        const filters = schemas.suggest_pantry.parse(input);
        const d = await today();
        const suggestions = ideas(
          d.pantry,
          d.remaining,
          d.targets,
          d.goals?.calorieDirection ?? "max",
          filters,
        );
        return {
          remaining: d.remaining,
          suggestions,
          items: d.pantry.filter((i) =>
            suggestions.some((s) => s.names.includes(i.name)),
          ),
        };
      }
      case "remove_pantry":
      case "remove_saved": {
        const { name } = schemas[action].parse(input);
        await sql(
          action === "remove_saved"
            ? "DELETE FROM saved WHERE name=?"
            : "DELETE FROM pantry WHERE name=?",
          name,
        ).run();
        break;
      }
      case "save_pantry":
      case "save_meal": {
        const { name, ...item } = schemas[action].parse(input);
        const table = action === "save_meal" ? "saved" : "pantry";
        const saved = await sql(
          `INSERT OR REPLACE INTO ${table} SELECT ?,? WHERE (SELECT count(*) FROM ${table})<100 OR EXISTS(SELECT 1 FROM ${table} WHERE name=?)`,
          name,
          JSON.stringify({
            ...item,
            protein: undefined,
            nutrients: values(item),
          }),
          name,
        ).run();
        if (!saved.meta.changes)
          throw new Conflict(
            "List full. Remove an item before adding another.",
          );
        break;
      }
      case "log_saved":
      case "log_meal": {
        const args = schemas[action].parse(input);
        const original = originalRequest(args);
        const saved =
          "name" in args
            ? await sql(
                "SELECT food FROM saved WHERE name=?",
                args.name,
              ).first<string>("food")
            : null;
        if ("name" in args && !saved) {
          // A lost acknowledgement can outlive the template. Never recreate a removed entry.
          const prior = await sql(
            "SELECT original FROM meals WHERE id=? AND day=? AND deleted=0",
            args.id,
            day,
          ).first("original");
          if (prior === original) break;
          throw new Conflict("Unknown saved meal");
        }
        const f = "name" in args ? food.parse(JSON.parse(saved!)) : args;
        const eaten =
          "eaten" in args && args.eaten ? new Date(args.eaten) : now;
        if (localDay(eaten, zone) !== day)
          throw new Conflict("Only meals from today can be logged");
        const favorite = "favorite" in args ? args.favorite : undefined;
        const map = values(f);
        const result = await writeMeal(
          sql(
            "INSERT INTO meals (id,day,eaten,description,serving,calories,protein,nutrients,estimated,original,slot_id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (? IS NULL OR EXISTS(SELECT 1 FROM meal_slots WHERE id=?)) AND " +
              (favorite ? favoriteGuard : "1") +
              " ON CONFLICT(id) DO NOTHING",
            args.id,
            day,
            eaten.toISOString(),
            f.description,
            f.serving,
            f.calories,
            map.protein ?? 0,
            JSON.stringify(map),
            +f.estimated,
            original,
            args.slotId ?? null,
            args.slotId ?? null,
            args.slotId ?? null,
            ...(favorite ? [favorite] : []),
          ),
          favorite,
          f,
        );
        if (
          !result.meta.changes &&
          (await sql(
            "SELECT original FROM meals WHERE id=? AND day=? AND deleted=0",
            args.id,
            day,
          ).first("original")) !== original
        )
          throw new Conflict(
            favorite
              ? "Check the diary and use a new favorite name with space in Regulars."
              : "ID already used or slot unavailable. Check the diary before retrying.",
          );
        break;
      }
      case "update_meal":
      case "remove_meal": {
        const f =
          action === "update_meal"
            ? schemas.update_meal.parse(input)
            : schemas.remove_meal.parse(input);
        const replacement =
          action === "update_meal" ? schemas.update_meal.parse(input) : null;
        // An older editor sends protein alone and cannot display other nutrients.
        // An explicit map is a full replacement, including {} to clear all values.
        if (
          replacement &&
          replacement.protein !== undefined &&
          replacement.nutrients === undefined
        ) {
          const raw = await sql(
            "SELECT nutrients FROM meals WHERE id=? AND revision=? AND day=? AND deleted=0",
            replacement.id,
            replacement.revision,
            day,
          ).first<string>("nutrients");
          if (raw) {
            const prior = decode({ nutrients: raw }).nutrients;
            replacement.nutrients = { ...prior, protein: replacement.protein };
          }
        }
        const update = replacement
          ? [
              "description=?,serving=?,calories=?,protein=?,nutrients=?,estimated=?",
              replacement.description,
              replacement.serving,
              replacement.calories,
              values(replacement).protein ?? 0,
              JSON.stringify(values(replacement)),
              +replacement.estimated,
            ]
          : ["deleted=1"];
        const favorite = replacement?.favorite;
        const slot = replacement?.slotId;
        if (slot !== undefined) {
          update[0] += ",slot_id=?";
        }
        const result = await writeMeal(
          sql(
            "UPDATE meals SET " +
              update[0] +
              ",revision=revision+1 WHERE id=? AND revision=? AND day=? AND deleted=0 AND (? IS NULL OR EXISTS(SELECT 1 FROM meal_slots WHERE id=?))" +
              (favorite ? " AND " + favoriteGuard : ""),
            ...update.slice(1),
            ...(slot === undefined ? [] : [slot]),
            f.id,
            f.revision,
            day,
            slot ?? null,
            slot ?? null,
            ...(favorite ? [favorite] : []),
          ),
          favorite,
          replacement,
        );
        if (!result.meta.changes)
          throw new Conflict(
            favorite
              ? "Refresh today and check the favorite name and available space in Regulars."
              : "Entry changed. Refresh today before editing.",
          );
        break;
      }
      default:
        throw new Conflict("Unknown operation");
    }
    return today();
  }
  return {
    today,
    apply,
    changes: async (after: number) =>
      (
        await sql(
          // Each event references current values. Paginate by the last change per meal
          // so intermediate revisions don't export the same sample repeatedly.
          "WITH latest AS (SELECT meal,MAX(seq) AS seq FROM changes WHERE seq>? GROUP BY meal ORDER BY seq LIMIT 100) SELECT latest.seq," +
            fields +
            ",deleted FROM latest JOIN meals ON latest.meal=meals.id ORDER BY latest.seq",
          after,
        ).all()
      ).results.map((r) => decode(r)),
  };
}
