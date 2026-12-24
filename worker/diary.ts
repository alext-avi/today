import { z } from "zod";
const label = z.string().trim().min(1).max(160);
const id = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const food = z
  .object({
    description: label,
    serving: label,
    calories: z.int().min(0).max(50000),
    protein: z.number().min(0).max(5000).multipleOf(0.1),
    estimated: z.boolean(),
  })
  .strict();
const existing = z.object({ id, revision: z.int().positive() });
export const schemas = {
  get_today: z.object({}).strict(),
  set_goals: z
    .object({
      calories: z.int().positive().max(50000),
      protein: z.number().positive().max(5000).multipleOf(0.1),
    })
    .strict(),
  log_meal: food.extend({
    id: id.describe(
      "Fresh unique request ID. Reuse only when retrying the same log.",
    ),
    eaten: z.iso.datetime({ offset: true }).optional(),
  }),
  update_meal: existing.extend(food.shape).strict(),
  remove_meal: existing.strict(),
  save_meal: food.extend({ name: label }),
  log_saved: z.object({ name: label, id }).strict(),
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
  "id,eaten,description,serving,calories,protein,estimated,revision";
type Meal = z.infer<typeof schemas.update_meal> & { eaten: string };
export function diary(db: D1Database, zone: string, now = new Date()) {
  const day = localDay(now, zone);
  const sql = (q: string, ...values: unknown[]) =>
    db.prepare(q).bind(...values);
  async function today() {
    const [goals, meals, saved, frequent] = await db.batch<
      Record<string, unknown>
    >([
      sql("SELECT calories,protein FROM goals WHERE id=1"),
      sql(
        "SELECT " +
          fields +
          " FROM meals WHERE day=? AND deleted=0 ORDER BY eaten,id",
        day,
      ),
      sql("SELECT name,food FROM saved ORDER BY name LIMIT 100"),
      sql(
        "SELECT description,serving,calories,protein,estimated FROM meals WHERE deleted=0 GROUP BY description,serving,calories,protein,estimated HAVING count(*)>=2 ORDER BY count(*) DESC,max(eaten) DESC LIMIT 5",
      ),
    ]);
    const target = goals.results[0] as
      { calories: number; protein: number } | undefined;
    const entries = (meals.results as Meal[]).map((m) => ({
      ...m,
      estimated: !!m.estimated,
    }));
    const calories = entries.reduce((a, b) => a + b.calories, 0),
      protein =
        Math.round(entries.reduce((a, b) => a + b.protein, 0) * 10) / 10;
    return {
      day,
      zone,
      asOf: now.toISOString(),
      goals: target ?? null,
      calories,
      protein,
      remaining: target
        ? {
            calories: target.calories - calories,
            protein: Math.round((target.protein - protein) * 10) / 10,
          }
        : null,
      entries,
      saved: saved.results.map((r) => ({
        name: r.name,
        ...JSON.parse(String(r.food)),
      })),
      frequent: frequent.results.map((r) => ({
        ...r,
        estimated: !!r.estimated,
      })),
    };
  }
  async function apply(action: Action, input: unknown) {
    switch (action) {
      case "get_today":
        schemas.get_today.parse(input);
        break;
      case "set_goals": {
        const g = schemas.set_goals.parse(input);
        await sql(
          "INSERT OR REPLACE INTO goals VALUES(1,?,?)",
          g.calories,
          g.protein,
        ).run();
        break;
      }
      case "save_meal": {
        const { name, ...item } = schemas.save_meal.parse(input);
        await sql(
          "INSERT OR REPLACE INTO saved VALUES(?,?)",
          name,
          JSON.stringify(item),
        ).run();
        break;
      }
      case "log_saved":
      case "log_meal": {
        const args = schemas[action].parse(input);
        const original = JSON.stringify(args);
        const saved =
          "name" in args
            ? await sql(
                "SELECT food FROM saved WHERE name=?",
                args.name,
              ).first<string>("food")
            : null;
        if ("name" in args && !saved) throw new Conflict("Unknown saved meal");
        const f = "name" in args ? food.parse(JSON.parse(saved!)) : args;
        const eaten =
          "eaten" in args && args.eaten ? new Date(args.eaten) : now;
        if (localDay(eaten, zone) !== day)
          throw new Conflict("Only meals from today can be logged");
        const result = await sql(
          "INSERT INTO meals (id,day,eaten,description,serving,calories,protein,estimated,original) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
          args.id,
          day,
          eaten.toISOString(),
          f.description,
          f.serving,
          f.calories,
          f.protein,
          +f.estimated,
          original,
        ).run();
        if (
          !result.meta.changes &&
          (await sql(
            "SELECT original FROM meals WHERE id=? AND day=? AND deleted=0",
            args.id,
            day,
          ).first("original")) !== original
        )
          throw new Conflict(
            "ID already used. Check the diary before retrying.",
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
        const update = replacement
          ? [
              "description=?,serving=?,calories=?,protein=?,estimated=?",
              replacement.description,
              replacement.serving,
              replacement.calories,
              replacement.protein,
              +replacement.estimated,
            ]
          : ["deleted=1"];
        const result = await sql(
          "UPDATE meals SET " +
            update[0] +
            ",revision=revision+1 WHERE id=? AND revision=? AND day=? AND deleted=0",
          ...update.slice(1),
          f.id,
          f.revision,
          day,
        ).run();
        if (!result.meta.changes)
          throw new Conflict("Entry changed. Refresh today before editing.");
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
          "SELECT seq," +
            fields +
            ",deleted FROM changes JOIN meals ON changes.meal=meals.id WHERE seq>? ORDER BY seq LIMIT 100",
          after,
        ).all()
      ).results,
  };
}
