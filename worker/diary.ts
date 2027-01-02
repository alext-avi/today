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
import {
  catalog,
  keys,
  round,
  status,
  type Direction,
  type Values,
} from "../mobile/nutrients.ts";
import {
  asShown,
  widgetHeader,
  credit,
  levels,
  share,
  type Activity,
  type Level,
} from "../mobile/activity.ts";
import {
  describes,
  servingAmount,
  validUnit,
  type Portion,
} from "../mobile/portion.ts";
import {
  clockTime,
  slotId,
  saveSlot,
  removeSlot,
  save as saveMealSlot,
  minutesOf,
  nearest,
  summarize,
} from "./slots.ts";
import { z } from "zod";
const label = z.string().trim().min(1).max(160);
const id = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const portionAmount = z.number().positive().max(1000000).multipleOf(0.001);
const portion = z.strictObject({
  amount: portionAmount,
  unit: z.string().refine(validUnit),
  reference: z.strictObject({
    amount: portionAmount,
    calories: z.int().min(0).max(50000),
    nutrients,
  }),
});
const plainFood = z
  .object({
    description: label,
    serving: label,
    calories: z.int().min(0).max(50000),
    protein: z.number().min(0).max(1000000).multipleOf(0.001).optional(),
    nutrients: nutrients.optional(),
    estimated: z.boolean(),
  })
  .strict();
// For one food, from the iPhone app. Chat apps send the text and totals only.
const food = plainFood.extend({ portion: portion.optional() });
// Foods eaten or saved together. New actions take the nutrient map only.
export const MAX_ITEMS = 20;
const items = z
  .array(plainFood.omit({ protein: true }))
  .min(1)
  .max(MAX_ITEMS);
type Item = z.infer<typeof items>[number];
// The phone setup screen edits a subset of settings, never a replacement list.
const welcomeGoals = z
  .strictObject({
    calories: z.int().positive().max(50000).optional(),
    wake: clockTime.optional(),
    sleep: clockTime.optional(),
    protein: targetSchema.shape.amount.nullable().optional(),
  })
  .refine((p) => Object.keys(p).length > 0);
const kcal = z.int().nonnegative().max(20000);
// From the phone only. Not in schemas, which would make it a chat tool.
const activityTotal = z.strictObject({
  id: z.uuid(),
  day: z.iso.date(),
  zone: z.string().max(100),
  reading: z.strictObject({ moving: kcal, other: kcal }).nullable(),
});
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
  set_activity: z.strictObject({
    level: z.enum(["off", ...levels]),
    calories: z
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe(
        "The base goal, for a day with almost no movement. Required to turn activity on.",
      ),
  }),
  log_meal: food.extend({
    slotId: slotId.nullish(),
    favorite: label.optional(),
    id: id.describe(
      "Fresh unique request ID. Reuse only when retrying the same log.",
    ),
    eaten: z.iso.datetime({ offset: true }).optional(),
  }),
  log_items: z.strictObject({
    // Later items add a three-character suffix to this id.
    id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,77}$/)
      .describe(
        "Fresh unique request ID for the whole meal. Reuse only when retrying the same request.",
      ),
    slotId: slotId.nullish().describe("One slot for every item."),
    eaten: z.iso.datetime({ offset: true }).optional(),
    items: items.describe("One item per distinct food or drink."),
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
  save_items: z.strictObject({
    name: label,
    slotId: slotId
      .nullish()
      .describe("Default slot from get_today for logging this regular."),
    items: items.describe("One item per distinct food or drink."),
  }),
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
  log_saved: z.strictObject({
    name: label,
    id,
    slotId: slotId.nullish(),
    eaten: z.iso.datetime({ offset: true }).optional(),
  }),
};
export type Action = keyof typeof schemas;
export class Conflict extends Error {}
function servingProblem(foods: { serving: string }[]) {
  const index = foods.findIndex((f) => !servingAmount(f.serving));
  if (index < 0) return null;
  const which = foods.length === 1 ? "This food" : "Food " + (index + 1);
  return (
    which +
    " needs a positive amount and unit in serving, such as 1 slice, 2 pieces or 170 g. Use a short unit name of up to 32 letters with spaces, hyphens or apostrophes. Ask for the amount or unit if unclear."
  );
}
export function localDay(date: Date, zone: string) {
  return dayFormat(zone).format(date);
}
const dayFormat = (zone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
const timeFormat = (zone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  });
const localTime = (date: Date, zone: string) => timeFormat(zone).format(date);
// Clock times where each meal was logged, with that place's offset. Building a
// formatter is slow, so a day's meals share one per zone.
function localStamps() {
  const formats = new Map<string, Intl.DateTimeFormat[]>();
  return (iso: string, zone: string) => {
    const format = formats.get(zone) ?? [dayFormat(zone), timeFormat(zone)];
    formats.set(zone, format);
    const at = new Date(iso);
    const local = format.map((f) => f.format(at)).join("T");
    const offset =
      Date.parse(local + "Z") / 60000 - Math.floor(at.getTime() / 60000);
    const size = Math.abs(offset);
    return (
      local +
      at.toISOString().slice(16, 19) +
      (offset < 0 ? "-" : "+") +
      String(Math.floor(size / 60)).padStart(2, "0") +
      ":" +
      String(size % 60).padStart(2, "0")
    );
  };
}
const fields =
  "id,eaten,description,serving,calories,protein,nutrients,estimated,revision";
type Meal = Omit<
  z.infer<typeof schemas.update_meal>,
  "nutrients" | "portion"
> & {
  eaten: string;
  nutrients: string | null;
  portion: string | null;
};
// A stored food. Leaves the portion out if a client that doesn't know about it has
// changed the food.
function current<
  T extends {
    serving: string;
    calories: number;
    protein?: number;
    nutrients?: unknown;
    portion?: unknown;
  },
>({ portion: raw, ...row }: T) {
  const food = decode(row);
  const { data } = portion.safeParse(
    typeof raw === "string" ? JSON.parse(raw) : raw,
  );
  return {
    ...food,
    ...(data && describes(data, food) ? { portion: data } : {}),
  };
}
// A food logged several times, with the newest portion that still fits it.
function newest<T extends Parameters<typeof current>[0]>(
  food: T,
  portions: string,
) {
  const logged: { eaten: string; portion: unknown }[] = JSON.parse(portions);
  logged.sort((a, b) => b.eaten.localeCompare(a.eaten));
  const portion = logged.find(
    (m) => current({ ...food, ...m }).portion,
  )?.portion;
  return current({ ...food, portion });
}
// Chat apps and meal chat read the same from the serving text and totals.
export function withoutPortions<T extends object>(value: T): T {
  const { portions, ...rest } = value as Record<string, unknown>;
  for (const [key, list] of Object.entries(rest))
    if (Array.isArray(list))
      rest[key] = list.map((item) => {
        if (!item || typeof item !== "object") return item;
        const { portion, ...food } = item;
        return food;
      });
  return rest as T;
}
function checkPortion(item: z.infer<typeof food>) {
  if (
    item.portion &&
    !describes(item.portion, { ...item, nutrients: values(item) })
  )
    throw new SyntaxError("The portion doesn't match the food");
}
// One portion standing for several foods, for clients that show a regular as one
// line. A nutrient unknown in any item stays unknown in the sum.
function combine(list: Item[]) {
  const names = list.map((i) => i.description).join(", ");
  const nutrients: Values = {};
  for (const key of keys)
    if (list.every((i) => i.nutrients?.[key] !== undefined))
      nutrients[key] = round(list.reduce((n, i) => n + i.nutrients![key]!, 0));
  const calories = list.reduce((n, i) => n + i.calories, 0);
  if (calories > 50000 || Object.values(nutrients).some((n) => n! > 1000000))
    throw new Conflict("These foods add up to more than one regular can hold.");
  return food.parse({
    description:
      names.length > 160
        ? names.slice(0, 159).replace(/[\ud800-\udbff]$/, "") + "…"
        : names,
    serving: list.length + " items",
    calories,
    nutrients,
    estimated: list.some((i) => i.estimated),
  });
}
// Regulars with several foods keep them in food.items beside the combined
// portion, so the previous Worker and older apps can still read the row.
function library(rows: Record<string, unknown>[], pantry: boolean) {
  const schema = (pantry ? schemas.save_pantry : schemas.save_meal).strip();
  return rows.flatMap((r) => {
    try {
      const raw = JSON.parse(String(r.food));
      const { portion: measured, ...rest } = raw;
      const parsed = schema.parse({ ...rest, name: r.name });
      const list = pantry || !raw.items ? null : items.parse(raw.items);
      const slot = pantry ? undefined : slotId.safeParse(raw.slotId).data;
      return [
        {
          ...current({ ...parsed, portion: measured }),
          // Keep nested foods valid inputs for save_items and log_items.
          // Only the outer legacy portion needs a protein placeholder.
          ...(list ? { items: list } : {}),
          ...(slot ? { slotId: slot } : {}),
          available: "available" in parsed ? !!parsed.available : true,
        },
      ];
    } catch {
      return [];
    }
  });
}
// Old editors send protein alone, including a placeholder zero for unknown
// protein. An explicit nutrient map is always a full replacement.
function preserveNutrients(
  item: z.infer<typeof food>,
  prior: ReturnType<typeof values>,
) {
  if (item.protein === 0 && prior.protein === undefined) delete item.protein;
  item.nutrients = { ...prior, protein: item.protein };
}
// Keep the pre-migration serialization for protein-only retries.
async function originalRequest(
  input:
    | z.infer<typeof schemas.log_meal>
    | z.infer<typeof schemas.log_saved>
    | z.infer<typeof schemas.log_items>,
) {
  if ("name" in input) return JSON.stringify(input);
  if ("items" in input) {
    // Every row of the meal stores this, so keep a digest instead of the list.
    const text = JSON.stringify({
      ...input,
      items: input.items.map((i) => ({ ...i, nutrients: values(i) })),
    });
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text),
    );
    return (
      "items:" +
      [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
    );
  }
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
// Regulars may hold rows an older version wrote badly, so test before reading JSON.
const hasItems =
  "CASE WHEN json_valid(food) THEN json_type(food,'$.items') END IS NOT NULL";
const stored = (...fields: string[]) =>
  `CASE WHEN json_valid(food) THEN json_object(${fields.map((f) => `'${f}',json_extract(food,'$.${f}')`)}) ELSE '{}' END`;
const storedSlot = stored("slotId");
// For a change that says nothing about the portion. It is left out when read if it no
// longer matches.
export const storedExtras = stored("slotId", "portion");
// Every statement below is scoped by user_id. Keep it first in each WHERE clause.
// The goals that apply on the current day, for later. The same goals write nothing.
export const keepGoals = (
  db: D1Database,
  user: string,
  day: string,
  zone: string,
) =>
  db
    .prepare(
      `INSERT INTO day_goals(user_id,day,calories,direction,targets)
      SELECT ?1,?2,
        settings.calories+coalesce(iif(activity_day=?2,
          CAST(round((activity_moving*json_extract(?4,'$.'||activity||'.moving')
            +activity_other*json_extract(?4,'$.'||activity||'.other'))/10)*10 AS INTEGER),NULL),0),
        direction,
        (SELECT json_group_array(json_object('key',key,'amount',amount,'direction',direction))
          FROM (SELECT key,amount,direction FROM nutrient_targets WHERE user_id=?1 ORDER BY key))
      FROM users LEFT JOIN settings ON user_id=users.id WHERE users.id=?1 AND zone=?3
      ON CONFLICT(user_id,day) DO UPDATE SET calories=excluded.calories,
        direction=excluded.direction,targets=excluded.targets
      WHERE (day_goals.calories,day_goals.direction,day_goals.targets)
        IS NOT (excluded.calories,excluded.direction,excluded.targets)`,
    )
    .bind(user, day, zone, JSON.stringify(share));

export function diary(
  db: D1Database,
  user: string,
  zone: string,
  now = new Date(),
) {
  const day = localDay(now, zone);
  // Frequent foods cover 30 diary days, today included, to bound rows scanned.
  const recent = new Date(Date.parse(day) - 29 * 86400000)
    .toISOString()
    .slice(0, 10);
  const sql = (q: string, ...values: unknown[]) =>
    db.prepare(q).bind(...values);
  // D1 runs the batch in one transaction. Only a successful diary mutation
  // can create a regular. Replays and stale revisions change zero rows.
  const favoriteGuard =
    "NOT EXISTS (SELECT 1 FROM regulars WHERE user_id=? AND name=?) AND (SELECT count(*) FROM regulars WHERE user_id=?)<100";
  // Every change to a goal, activity or meal, even of its slot, goes through here, so
  // the day's goals are saved with it.
  const change = async (...queries: D1PreparedStatement[]) =>
    (await db.batch([...queries, keepGoals(db, user, day, zone)]))[0];
  async function writeMeal(
    statement: D1PreparedStatement,
    favorite: string | undefined,
    item: z.infer<typeof food> | null,
  ) {
    if (!favorite) return change(statement);
    if (!item) throw new Conflict("Missing food");
    const regular = food.parse({
      description: item.description,
      serving: item.serving,
      calories: item.calories,
      nutrients: values(item),
      estimated: item.estimated,
      portion: item.portion,
    });
    return change(
      statement,
      sql(
        "INSERT INTO regulars(user_id,name,food) SELECT ?,?,? WHERE changes()=1",
        user,
        favorite,
        JSON.stringify(regular),
      ),
    );
  }
  const goalsQuery = () =>
    sql(
      "SELECT calories,direction AS calorieDirection,wake,sleep,activity,activity_id AS activityId,iif(activity_day=?,activity_moving,NULL) AS moving,activity_other AS other FROM settings WHERE user_id=?",
      day,
      user,
    );
  const targetsQuery = () =>
    sql(
      "SELECT key,amount,direction,pinned FROM nutrient_targets WHERE user_id=? ORDER BY rowid",
      user,
    );
  // Both routes use the same rollup. The widget separately adds logging status and overdue reminder names.
  function summary(
    goals: Record<string, unknown>[],
    rows: Record<string, unknown>[],
    entries: {
      calories: number;
      protein: number;
      nutrients: Values;
    }[],
  ) {
    const row = goals[0] as
      | {
          calories: number;
          calorieDirection: Direction;
          wake: string;
          sleep: string;
          activity: Level | null;
          activityId: string;
          moving: number | null;
          other: number | null;
        }
      | undefined;
    const {
      activity: level = null,
      activityId = "",
      moving = null,
      other = null,
      ...goal
    } = row ?? {};
    const added =
      level && moving !== null && other !== null
        ? credit({ moving, other }, level)
        : null;
    const total = row ? row.calories + (added ?? 0) : 0;
    const activity: Activity | null = level && {
      id: activityId,
      level,
      calories: added,
      goal: total,
    };
    const calories = entries.reduce((s, m) => s + m.calories, 0);
    const protein =
      Math.round(entries.reduce((s, m) => s + m.protein, 0) * 1000) / 1000;
    const targets = summarizeTargets(
      rows,
      entries,
      row ? Math.min(1, calories / total) : null,
    );
    const proteinTarget = targets.find((t) => t.key === "protein");
    return {
      day,
      zone,
      asOf: now.toISOString(),
      calories,
      protein,
      targets,
      activity,
      goals: row
        ? {
            ...(goal as Omit<
              typeof row,
              "activity" | "activityId" | "moving" | "other"
            >),
            protein: proteinTarget?.amount ?? 0,
            proteinEnabled: !!proteinTarget,
          }
        : null,
    };
  }
  async function totals(widget = false) {
    const [goals, rows, meals, reminders] = await db.batch<
      Record<string, unknown>
    >([
      goalsQuery(),
      targetsQuery(),
      sql(
        "SELECT calories,protein,nutrients,slot_id AS slotId FROM entries WHERE user_id=? AND day=? AND deleted=0",
        user,
        day,
      ),
      ...(widget
        ? [
            sql(
              "SELECT id,name,time,remind,remind_at FROM slots WHERE user_id=? AND remind=1 ORDER BY time,name",
              user,
            ),
          ]
        : []),
    ]);
    const header: Partial<ReturnType<typeof widgetHeader>> = reminders
      ? widgetHeader(
          meals.results,
          summarize(
            reminders.results,
            meals.results,
            minutesOf(localTime(now, zone)),
          ),
        )
      : {};
    return {
      ...header,
      ...asShown(
        summary(
          goals.results,
          rows.results,
          (
            meals.results as Pick<Meal, "calories" | "protein" | "nutrients">[]
          ).map(decode),
        ),
      ),
    };
  }
  async function today() {
    const [goals, meals, saved, frequent, pantryRows, slotRows, targetRows] =
      await db.batch<Record<string, unknown>>([
        goalsQuery(),
        sql(
          "SELECT " +
            fields +
            ",portion,zone,slot_id AS slotId FROM entries WHERE user_id=? AND day=? AND deleted=0 ORDER BY eaten,id",
          user,
          day,
        ),
        sql(
          "SELECT name,food FROM regulars WHERE user_id=? ORDER BY name LIMIT 100",
          user,
        ),
        sql(
          "SELECT description,serving,calories,protein,nutrients,estimated,json_group_array(json_object('eaten',eaten,'portion',json(portion))) FILTER (WHERE portion IS NOT NULL) AS portions FROM entries WHERE user_id=? AND day BETWEEN ? AND ? AND deleted=0 GROUP BY description,serving,calories,protein,nutrients,estimated HAVING count(*)>=2 ORDER BY count(*) DESC,max(eaten) DESC LIMIT 5",
          user,
          recent,
          day,
        ),
        sql(
          "SELECT name,food FROM pantry_items WHERE user_id=? ORDER BY name LIMIT 100",
          user,
        ),
        sql(
          "SELECT id,name,time,remind,revision,remind_at FROM slots WHERE user_id=? ORDER BY time,name",
          user,
        ),
        targetsQuery(),
      ]);
    const stamp = localStamps();
    const entries = (meals.results as (Meal & { zone: string | null })[]).map(
      ({ zone: logged, ...m }) => ({
        ...current(m),
        eaten: stamp(m.eaten, logged ?? zone),
        estimated: !!m.estimated,
      }),
    );
    const totals = summary(goals.results, targetRows.results, entries);
    const { calories, protein, targets } = totals;
    // Activity included. Only `goals` keeps the base, which is what people edit.
    const target = asShown(totals).goals;
    const pantry = library(pantryRows.results, true);
    const remaining = target
      ? {
          calories: target.calories - calories,
          protein: Math.round((target.protein - protein) * 10) / 10,
        }
      : null;
    const parts = localTime(now, zone);
    const elapsed = target
      ? Math.min(
          1,
          Math.max(
            0,
            (minutesOf(parts) - minutesOf(target.wake)) /
              (minutesOf(target.sleep) - minutesOf(target.wake)),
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
      ...totals,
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
      slots: summarize(slotRows.results, entries, minutesOf(parts)),
      remaining,
      pantry,
      suggestions: ideas(
        pantry,
        remaining,
        targets,
        target?.calorieDirection ?? "max",
      ),
      entries,
      // A regular outlives its default slot.
      saved: library(saved.results, false).map(
        ({ available, slotId, ...item }) =>
          slotRows.results.some((s) => s.id === slotId)
            ? { ...item, slotId }
            : item,
      ),
      frequent: (
        frequent.results as (Omit<Meal, "eaten" | "portion"> & {
          portions: string;
        })[]
      ).map(({ portions, ...m }) => ({
        ...newest(m, portions),
        estimated: !!m.estimated,
      })),
      // Tells the app that it may send one.
      portions: true,
    };
  }
  const upsert = (t: z.infer<typeof targetSchema>) =>
    sql(
      "INSERT INTO nutrient_targets(user_id,key,amount,direction,pinned) VALUES(?,?,?,?,coalesce(?,1)) ON CONFLICT(user_id,key) DO UPDATE SET amount=excluded.amount,direction=excluded.direction,pinned=coalesce(?,nutrient_targets.pinned)",
      user,
      t.key,
      t.amount,
      t.direction,
      t.pinned == null ? null : +t.pinned,
      t.pinned == null ? null : +t.pinned,
    );
  // Omitted values keep what is stored, or take the column default on first save.
  const saveSettings = (
    calories: number,
    direction?: Direction,
    hours?: { wake: string; sleep: string },
  ) =>
    sql(
      "INSERT INTO settings(user_id,calories,direction,wake,sleep) VALUES(?1,?2,coalesce(?3,'max'),coalesce(?4,'07:00'),coalesce(?5,'23:00')) ON CONFLICT(user_id) DO UPDATE SET calories=?2,direction=coalesce(?3,direction),wake=coalesce(?4,wake),sleep=coalesce(?5,sleep)",
      user,
      calories,
      direction ?? null,
      hours?.wake ?? null,
      hours?.sleep ?? null,
    );
  async function apply(
    action: Action,
    input: unknown,
    reviewedVersion?: string,
    // MCP requires scalable servings and infers omitted meal slots.
    fromMcp = false,
    // The iPhone app sends when a meal was started, so a form left open past midnight
    // is saved on its own day.
    pastDays = false,
  ) {
    switch (action) {
      case "get_today":
        schemas.get_today.parse(input);
        break;
      case "save_slot": {
        if (!(await saveMealSlot(db, user, saveSlot.parse(input))))
          throw new Conflict(
            "Refresh your slots. Use a unique name and up to 12 slots.",
          );
        break;
      }
      case "remove_slot": {
        const { id, revision } = removeSlot.parse(input);
        if (
          !(
            await change(
              sql(
                "DELETE FROM slots WHERE user_id=? AND id=? AND revision=?",
                user,
                id,
                revision,
              ),
            )
          ).meta.changes
        )
          throw new Conflict("Slot changed. Refresh before removing.");
        break;
      }
      case "attribute_meal": {
        const f = schemas.attribute_meal.parse(input);
        if (
          !(
            await change(
              sql(
                "UPDATE entries SET slot_id=?,revision=revision+1 WHERE user_id=? AND id=? AND revision=? AND day=? AND deleted=0 AND (? IS NULL OR EXISTS(SELECT 1 FROM slots WHERE user_id=? AND id=?))",
                f.slotId,
                user,
                f.id,
                f.revision,
                day,
                f.slotId,
                user,
                f.slotId,
              ),
            )
          ).meta.changes
        )
          throw new Conflict(
            "Check the slot and refresh the meal before retrying.",
          );
        break;
      }
      case "remove_target": {
        const { key } = removeTarget.parse(input);
        await change(
          sql(
            "DELETE FROM nutrient_targets WHERE user_id=? AND key=?",
            user,
            key,
          ),
        );
        break;
      }
      case "set_target": {
        const t = setTarget.parse(input),
          amount = convert(t);
        await change(
          t.key === "calories"
            ? saveSettings(amount, t.direction)
            : upsert({ ...t, key: t.key, amount }),
        );
        break;
      }
      case "set_goals": {
        const g = schemas.set_goals.parse(input);
        if ((g.wake || g.sleep) && (!g.wake || !g.sleep || g.wake >= g.sleep))
          throw new Conflict(
            "Use a wake time earlier than bedtime on the same day.",
          );
        const queries = [
          saveSettings(
            g.calories,
            g.calorieDirection,
            g.wake && g.sleep ? { wake: g.wake, sleep: g.sleep } : undefined,
          ),
        ];
        if (g.targets) {
          if (
            g.protein !== undefined ||
            new Set(g.targets.map((t) => t.key)).size !== g.targets.length
          )
            throw new Conflict("Choose one target per nutrient.");
          queries.push(
            sql("DELETE FROM nutrient_targets WHERE user_id=?", user),
            ...g.targets.map(upsert),
          );
        } else if (g.protein !== undefined)
          queries.push(
            upsert({ key: "protein", amount: g.protein, direction: "min" }),
          );
        await change(...queries);
        break;
      }
      case "set_activity": {
        const { level, calories } = schemas.set_activity.parse(input);
        // An existing goal may already assume some activity. Never start adding to
        // it without a base goal given for this.
        const { meta } = await change(
          sql(
            level === "off"
              ? "UPDATE settings SET calories=coalesce(?2,calories),activity=NULL,activity_id=NULL,activity_day=NULL,activity_moving=NULL,activity_other=NULL WHERE user_id=?1"
              : "UPDATE settings SET calories=coalesce(?2,calories),activity=?3,activity_id=coalesce(activity_id,?4) WHERE user_id=?1 AND (activity IS NOT NULL OR ?2 IS NOT NULL)",
            user,
            calories ?? null,
            ...(level === "off" ? [] : [level, crypto.randomUUID()]),
          ),
        );
        if (!meta.changes && !(await today()).goals)
          throw new Conflict("Set a calorie goal first.");
        if (!meta.changes)
          throw new Conflict(
            "Activity needs a calorie goal for a day with almost no movement. Nothing was changed.",
          );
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
            ? "DELETE FROM regulars WHERE user_id=? AND name=?"
            : "DELETE FROM pantry_items WHERE user_id=? AND name=?",
          user,
          name,
        ).run();
        break;
      }
      case "save_pantry":
      case "save_meal": {
        const { name, ...item } = schemas[action].parse(input);
        const table = action === "save_meal" ? "regulars" : "pantry_items";
        const problem = fromMcp && servingProblem([item]);
        if (problem) throw new Conflict(problem);
        if (item.protein !== undefined && item.nutrients === undefined) {
          const previous = await sql(
            `SELECT name,food FROM ${table} WHERE user_id=? AND name=?`,
            user,
            name,
          ).all<Record<string, unknown>>();
          const prior = library(previous.results, action === "save_pantry")[0];
          if (prior) preserveNutrients(item, prior.nutrients);
        }
        checkPortion(item);
        // This action can't show or send several foods or a default slot. Keep the
        // slot, and leave replacing the foods to save_items.
        const regular = action === "save_meal";
        const saved = await sql(
          `INSERT OR REPLACE INTO ${table}(user_id,name,food) SELECT ?1,?2,json_patch(?3,coalesce((SELECT ${item.portion ? storedSlot : storedExtras} FROM ${table} WHERE user_id=?1 AND name=?2),'{}')) WHERE ((SELECT count(*) FROM ${table} WHERE user_id=?1)<100 OR EXISTS(SELECT 1 FROM ${table} WHERE user_id=?1 AND name=?2))${
            regular
              ? ` AND NOT EXISTS(SELECT 1 FROM regulars WHERE user_id=?1 AND name=?2 AND ${hasItems})`
              : ""
          }`,
          user,
          name,
          JSON.stringify({
            ...item,
            protein: undefined,
            nutrients: values(item),
          }),
        ).run();
        if (!saved.meta.changes)
          throw new Conflict(
            regular &&
              (await sql(
                `SELECT 1 AS found FROM regulars WHERE user_id=? AND name=? AND ${hasItems}`,
                user,
                name,
              ).first("found"))
              ? "This regular has several foods. Replace them all with save_items, or use another name."
              : "List full. Remove an item before adding another.",
          );
        break;
      }
      case "save_items": {
        const f = schemas.save_items.parse(input);
        const problem = fromMcp && servingProblem(f.items);
        if (problem) throw new Conflict(problem);
        const list = f.items.map((i) => ({ ...i, nutrients: values(i) }));
        const regular =
          list.length > 1 ? { ...combine(list), items: list } : list[0];
        const saved = await sql(
          `INSERT OR REPLACE INTO regulars(user_id,name,food) SELECT ?1,?2,${
            // Leaving the slot out keeps it, as other edits do. Null clears it.
            f.slotId === undefined
              ? `json_patch(?3,coalesce((SELECT ${storedSlot} FROM regulars WHERE user_id=?1 AND name=?2),'{}'))`
              : "?3"
          } WHERE ((SELECT count(*) FROM regulars WHERE user_id=?1)<100 OR EXISTS(SELECT 1 FROM regulars WHERE user_id=?1 AND name=?2)) AND (?4 IS NULL OR EXISTS(SELECT 1 FROM slots WHERE user_id=?1 AND id=?4))`,
          user,
          f.name,
          JSON.stringify({ ...regular, slotId: f.slotId ?? undefined }),
          f.slotId ?? null,
        ).run();
        if (!saved.meta.changes)
          throw new Conflict(
            "Check the slot in get_today. If it exists, the list is full.",
          );
        break;
      }
      case "log_saved":
      case "log_items":
      case "log_meal": {
        const args = schemas[action].parse(input);
        if ("portion" in args) checkPortion(args);
        const anyDay = pastDays && !!args.eaten;
        const original =
          reviewedVersion === undefined
            ? await originalRequest(args)
            : JSON.stringify({ ...args, reviewedVersion });
        // The first item keeps the request id, so a retry always meets it even if
        // the regular has changed size since.
        const entryIds = (count: number) =>
          Array.from({ length: count }, (_, i) =>
            i ? args.id + "-" + String(i + 1).padStart(2, "0") : args.id,
          );
        const requestIds = () =>
          JSON.stringify(entryIds(action === "log_meal" ? 1 : MAX_ITEMS));
        const committed = async () =>
          (
            await sql(
              "SELECT id FROM entries WHERE user_id=? AND id IN (SELECT value FROM json_each(?)) AND original=? AND (day=? OR ?) AND deleted=0",
              user,
              requestIds(),
              original,
              day,
              +anyDay,
            ).all<{ id: string }>()
          ).results.map((r) => r.id);
        // Midnight or a trip can put a retry on another day than its meal. Say so,
        // or a chat app would log the meal again under a new id.
        const refuse = async (reason: string) => {
          const logged = await sql(
            "SELECT day FROM entries WHERE user_id=? AND id IN (SELECT value FROM json_each(?)) AND original=? AND deleted=0 LIMIT 1",
            user,
            requestIds(),
            original,
          ).first<string>("day");
          return new Conflict(
            logged && logged !== day
              ? `This was already logged on ${logged}, so nothing was added. If this is another meal, log it as a new entry with a new ID.`
              : reason,
          );
        };
        const reply = async (ids: string[]) => {
          const result = await today();
          return {
            ...result,
            logged: result.entries.filter((e) => ids.includes(e.id)),
          };
        };
        // A committed log survives changes to its template. Check before reading it.
        if (reviewedVersion !== undefined) {
          const ids = await committed();
          if (ids.length) return reply(ids);
        }
        const saved =
          "name" in args
            ? library(
                (
                  await sql(
                    reviewedVersion === undefined
                      ? "SELECT name,food FROM regulars WHERE user_id=? AND name=?"
                      : "SELECT name,food FROM regulars WHERE user_id=? AND name=? COLLATE BINARY AND version=?",
                    user,
                    args.name,
                    ...(reviewedVersion === undefined ? [] : [reviewedVersion]),
                  ).all<Record<string, unknown>>()
                ).results,
                false,
              )[0]
            : null;
        if ("name" in args && !saved) {
          // A lost acknowledgement can outlive the template. Never recreate a removed entry.
          const ids = await committed();
          if (ids.length) return reply(ids);
          throw await refuse("Unknown saved meal");
        }
        const portions: z.infer<typeof food>[] =
          "items" in args
            ? args.items
            : "name" in args
              ? (saved!.items ?? [saved!])
              : [args];
        const problem = fromMcp && servingProblem(portions);
        if (problem) {
          // A retry may predate this rule, or the saved meal may have changed.
          const prior = await committed();
          if (prior.length) return reply(prior);
          throw await refuse(problem);
        }
        const ids = entryIds(portions.length);
        if (ids.at(-1)!.length > 80) {
          // The regular may have grown since this request was saved.
          const prior = await committed();
          if (prior.length) return reply(prior);
          throw await refuse("Use a shorter request ID for this regular.");
        }
        let eaten = args.eaten ? new Date(args.eaten) : now;
        // A phone's clock may be ahead.
        if (anyDay && eaten > now) eaten = now;
        const on = localDay(eaten, zone);
        if (on !== day && !anyDay) {
          // After a trip, today's own meal can fall on another day here.
          const prior = await committed();
          if (prior.length) return reply(prior);
          throw await refuse("Only meals from today can be logged");
        }
        const favorite = "favorite" in args ? args.favorite : undefined;
        // An explicit slot must exist. A default one may have been removed since.
        // Siri only gets the slot it read aloud, never an unspoken default.
        let slot =
          args.slotId === undefined && reviewedVersion === undefined
            ? (saved?.slotId ?? null)
            : (args.slotId ?? null);
        if (fromMcp && args.slotId === undefined) {
          const slots = await sql(
            "SELECT id,time FROM slots WHERE user_id=? ORDER BY time,name",
            user,
          ).all<{ id: string; time: string }>();
          if (!slots.results.some((s) => s.id === slot))
            slot = nearest(slots.results, localTime(eaten, zone));
        }
        // One statement writes every item or none of them.
        const result = await writeMeal(
          sql(
            "INSERT INTO entries (user_id,id,day,eaten,description,serving,calories,protein,nutrients,estimated,portion,original,slot_id,zone) SELECT ?1,json_extract(item.value,'$.id'),?2,?3,json_extract(item.value,'$.description'),json_extract(item.value,'$.serving'),json_extract(item.value,'$.calories'),json_extract(item.value,'$.protein'),json_extract(item.value,'$.nutrients'),json_extract(item.value,'$.estimated'),json_extract(item.value,'$.portion'),?4,(SELECT id FROM slots WHERE user_id=?1 AND id=?5),?7 FROM json_each(?6) AS item WHERE EXISTS(SELECT 1 FROM users WHERE id=?1 AND zone=?7) AND (?8 IS NULL OR EXISTS(SELECT 1 FROM slots WHERE user_id=?1 AND id=?8)) AND NOT EXISTS(SELECT 1 FROM entries WHERE user_id=?1 AND id IN (SELECT value FROM json_each(?9)))" +
              (favorite
                ? " AND NOT EXISTS (SELECT 1 FROM regulars WHERE user_id=?1 AND name=?10) AND (SELECT count(*) FROM regulars WHERE user_id=?1)<100"
                : "") +
              (reviewedVersion !== undefined
                ? " AND EXISTS(SELECT 1 FROM regulars WHERE user_id=?1 AND name=?10 COLLATE BINARY AND version=?11)"
                : ""),
            user,
            on,
            eaten.toISOString(),
            original,
            slot,
            JSON.stringify(
              portions.map((p, i) => {
                const map = "name" in args ? (p.nutrients ?? {}) : values(p);
                return {
                  id: ids[i],
                  description: p.description,
                  serving: p.serving,
                  calories: p.calories,
                  protein: map.protein ?? 0,
                  nutrients: map,
                  estimated: +p.estimated,
                  portion: p.portion,
                };
              }),
            ),
            zone,
            args.slotId ?? null,
            JSON.stringify(ids),
            ...(favorite ? [favorite] : []),
            ...(reviewedVersion !== undefined && "name" in args
              ? [args.name, reviewedVersion]
              : []),
          ),
          favorite,
          portions[0],
        );
        if (result.meta.changes) return reply(ids);
        const prior = await committed();
        if (!prior.length)
          throw await refuse(
            favorite
              ? "Check the diary and use a new favorite name with space in Regulars."
              : "ID already used or slot unavailable. Check the diary before retrying.",
          );
        return reply(prior);
      }
      case "update_meal":
      case "remove_meal": {
        const f =
          action === "update_meal"
            ? schemas.update_meal.parse(input)
            : schemas.remove_meal.parse(input);
        const replacement =
          action === "update_meal" ? schemas.update_meal.parse(input) : null;
        const problem = fromMcp && replacement && servingProblem([replacement]);
        if (problem) throw new Conflict(problem);
        // An older editor sends protein alone and cannot display other nutrients.
        // An explicit map is a full replacement, including {} to clear all values.
        if (
          replacement &&
          replacement.protein !== undefined &&
          replacement.nutrients === undefined
        ) {
          const raw = await sql(
            "SELECT nutrients FROM entries WHERE user_id=? AND id=? AND revision=? AND day=? AND deleted=0",
            user,
            replacement.id,
            replacement.revision,
            day,
          ).first<string>("nutrients");
          if (raw)
            preserveNutrients(
              replacement,
              decode({ nutrients: raw }).nutrients,
            );
        }
        if (replacement) checkPortion(replacement);
        const update = replacement
          ? [
              "description=?,serving=?,calories=?,protein=?,nutrients=?,estimated=?,portion=coalesce(?,portion)",
              replacement.description,
              replacement.serving,
              replacement.calories,
              values(replacement).protein ?? 0,
              JSON.stringify(values(replacement)),
              +replacement.estimated,
              replacement.portion ? JSON.stringify(replacement.portion) : null,
            ]
          : ["deleted=1"];
        const favorite = replacement?.favorite;
        const slot = replacement?.slotId;
        if (slot !== undefined) {
          update[0] += ",slot_id=?";
        }
        const result = await writeMeal(
          sql(
            "UPDATE entries SET " +
              update[0] +
              ",revision=revision+1 WHERE user_id=? AND id=? AND revision=? AND day=? AND deleted=0 AND (? IS NULL OR EXISTS(SELECT 1 FROM slots WHERE user_id=? AND id=?))" +
              (favorite ? " AND " + favoriteGuard : ""),
            ...update.slice(1),
            ...(slot === undefined ? [] : [slot]),
            user,
            f.id,
            f.revision,
            day,
            slot ?? null,
            user,
            slot ?? null,
            ...(favorite ? [user, favorite, user] : []),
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
    user,
    day,
    today,
    totals,
    apply,
    // Replaces the day's totals. null withdraws them. Totals for another day or time
    // zone, or from before activity was last turned on, change nothing.
    async saveActivity(raw: unknown) {
      const total = activityTotal.parse(raw);
      if (total.day === day)
        await change(
          sql(
            "UPDATE settings SET activity_day=?2,activity_moving=?3,activity_other=?4 WHERE user_id=?1 AND activity_id=?5 AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND zone=?6)",
            user,
            day,
            total.reading?.moving ?? null,
            total.reading?.other ?? null,
            total.id,
            total.zone,
          ),
        );
      return today();
    },
    async welcomeGoals(raw: unknown) {
      const patch = welcomeGoals.parse(raw);
      // Read unedited fields inside the write transaction. An MCP or Siri
      // change between opening the form and saving must survive this update.
      const queries = [
        sql(
          `INSERT INTO settings(user_id, calories, wake, sleep)
         VALUES(?1, coalesce(?2,(SELECT calories FROM settings WHERE user_id=?1)),
           coalesce(?3,(SELECT wake FROM settings WHERE user_id=?1),'07:00'),
           coalesce(?4,(SELECT sleep FROM settings WHERE user_id=?1),'23:00'))
         ON CONFLICT(user_id) DO UPDATE SET calories=excluded.calories,
           wake=excluded.wake,sleep=excluded.sleep`,
          user,
          patch.calories ?? null,
          patch.wake ?? null,
          patch.sleep ?? null,
        ),
      ];
      if (patch.protein === null)
        queries.push(
          sql(
            "DELETE FROM nutrient_targets WHERE user_id=? AND key='protein'",
            user,
          ),
        );
      else if (patch.protein !== undefined)
        queries.push(
          sql(
            "INSERT INTO nutrient_targets(user_id,key,amount,direction) VALUES(?,'protein',?,'min') ON CONFLICT(user_id,key) DO UPDATE SET amount=excluded.amount",
            user,
            patch.protein,
          ),
        );
      try {
        await change(...queries);
      } catch (error) {
        if (
          error instanceof Error &&
          /CHECK constraint failed: wake<sleep|NOT NULL constraint failed: settings.calories/.test(
            error.message,
          )
        )
          throw new Conflict(
            "Check calories and waking hours. Reopen setup to load any changes.",
          );
        throw error;
      }
      return today();
    },
    changes: async (after: number) =>
      (
        await sql(
          // Each meal has only its newest change here, so a page reads no others.
          "WITH latest AS (SELECT entry,seq FROM entry_changes INDEXED BY change_feed WHERE user_id=?1 AND seq>?2 ORDER BY seq LIMIT 100) SELECT latest.seq," +
            fields +
            ",deleted FROM latest JOIN entries ON entries.user_id=?1 AND latest.entry=entries.id ORDER BY latest.seq",
          user,
          after,
        ).all()
      ).results.map((r) => ({
        ...decode(r),
        // Meal ids repeat across people, who may share one phone's Health store.
        sync: user + "." + r.id,
      })),
  };
}
