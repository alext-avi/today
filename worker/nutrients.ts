import { z } from "zod";
import {
  catalog,
  keys,
  round,
  status,
  type Values,
  type Nutrient,
  type Direction,
  type Target,
} from "../mobile/nutrients.ts";
const nutrient = z.enum(keys);
const direction = z.enum(["min", "max"]);
const amount = z.number().nonnegative().max(1000000).multipleOf(0.001);
export const nutrients = z.strictObject(
  Object.fromEntries(keys.map((k) => [k, amount.optional()])) as Record<
    Nutrient,
    z.ZodOptional<typeof amount>
  >,
);
export const targetSchema = z
  .object({
    key: nutrient,
    amount: amount.positive(),
    direction,
    pinned: z.boolean().optional(),
  })
  .strict();
export const setTarget = targetSchema.extend({
  key: z.enum(["calories", ...keys]),
  // Some clients turn the micro sign into the Greek letter that looks the same. Both are
  // listed, because a client may check its call against this list first.
  unit: z.enum(["kcal", "g", "mg", "µg", "\u03bcg", "ug"]).optional(),
});
export const removeTarget = z.strictObject({ key: nutrient });
export const mode = direction;
// Chat apps get this message, so it says what to change. Never put what was sent in it.
export class BadGoal extends SyntaxError {}
export function convert(t: z.infer<typeof setTarget>) {
  const scales = { g: 1000000, mg: 1000, µg: 1, "\u03bcg": 1, ug: 1 };
  if (t.key === "calories") {
    if (t.unit && t.unit !== "kcal")
      throw new BadGoal("unit must be kcal for Calories, or left out.");
    if (!z.int().min(1).max(50000).safeParse(t.amount).success)
      throw new BadGoal(
        "amount must be a whole number of kcal from 1 to 50000 for Calories.",
      );
    return t.amount;
  }
  const [name, unit] = catalog[t.key];
  if (t.unit === "kcal")
    throw new BadGoal(
      `unit must be g, mg or µg for ${name}, or left out for ${unit}.`,
    );
  const n = t.unit ? (t.amount * scales[t.unit]) / scales[unit] : t.amount;
  if (
    Math.abs(n - round(n)) > 1e-8 ||
    !amount.positive().safeParse(round(n)).success
  )
    throw new BadGoal(
      `amount for ${name}, converted to ${unit}, must be from 0.001 to 1000000 with up to three decimals.`,
    );
  return round(n);
}
export function values(food: { protein?: number; nutrients?: Values }): Values {
  const map = { ...food.nutrients };
  if (food.protein !== undefined) {
    if (map.protein !== undefined && food.protein !== map.protein)
      throw new SyntaxError("Conflicting protein values");
    map.protein = food.protein;
  }
  return Object.fromEntries(
    keys.filter((k) => map[k] !== undefined).map((k) => [k, map[k]]),
  );
}
export function decode<T extends { protein?: number; nutrients?: unknown }>(
  row: T,
) {
  let map: Values = {};
  if (row.nutrients == null) map = { protein: row.protein };
  else
    try {
      const raw =
        typeof row.nutrients === "string"
          ? JSON.parse(row.nutrients)
          : row.nutrients;
      for (const k of keys)
        if (amount.safeParse(raw?.[k]).success) map[k] = raw[k];
    } catch {}
  const { nutrients: _stored, ...rest } = row;
  return { ...rest, protein: map.protein ?? 0, nutrients: map };
}
export function summarizeTargets(
  rows: Record<string, unknown>[],
  entries: { nutrients: Values }[],
  fraction: number | null,
): Target[] {
  return rows.flatMap((r) => {
    const parsed = targetSchema.safeParse({ ...r, pinned: !!r.pinned });
    if (!parsed.success) return [];
    const { key, amount, direction, pinned } = parsed.data;
    let total = 0,
      unknown = 0;
    for (const item of entries) {
      const v = item.nutrients[key];
      if (v === undefined) unknown++;
      else total += v;
    }
    total = round(total);
    const pace = fraction === null ? null : round(amount * fraction);
    return [
      {
        key,
        amount,
        direction,
        pinned: !!pinned,
        total,
        unknown,
        pace,
        remaining: round(amount - total),
        status: status(direction, total, amount, pace, unknown),
      },
    ];
  });
}
type Item = {
  name: string;
  available: boolean;
  calories: number;
  nutrients: Values;
  estimated: boolean;
};
export function ideas(
  items: Item[],
  remaining: { calories: number; protein: number } | null,
  targets: Target[],
  calorieMode: Direction,
  filters: {
    maxCalories?: number;
    minProtein?: number;
    minimums?: Values;
    maximums?: Values;
  } = {},
) {
  const available = items.filter((i) => i.available);
  const limit = Math.min(
    calorieMode === "max" ? (remaining?.calories ?? Infinity) : Infinity,
    filters.maxCalories ?? Infinity,
  );
  const options = [];
  for (let i = 0; i < available.length; i++)
    for (let j = i; j < available.length; j++) {
      const parts = i === j ? [available[i]] : [available[i], available[j]];
      const calories = parts.reduce((n, p) => n + p.calories, 0);
      if (calories > limit) continue;
      const map: Values = {};
      for (const key of keys)
        if (parts.every((p) => p.nutrients[key] !== undefined))
          map[key] = round(parts.reduce((n, p) => n + p.nutrients[key]!, 0));
      if (
        keys.some(
          (k) =>
            (filters.minimums?.[k] !== undefined &&
              (map[k] ?? -1) < filters.minimums[k]!) ||
            (filters.maximums?.[k] !== undefined &&
              (map[k] ?? Infinity) > filters.maximums[k]!),
        )
      )
        continue;
      if ((map.protein ?? 0) < (filters.minProtein ?? 0)) continue;
      let score = 0;
      const risks: Nutrient[] = [];
      let blocked = false;
      for (const t of targets) {
        const known = round(
          parts.reduce((n, p) => n + (p.nutrients[t.key] ?? 0), 0),
        );
        if (t.direction === "max") {
          if (known > t.remaining) {
            blocked = true;
            break;
          }
          if (t.unknown || map[t.key] === undefined) risks.push(t.key);
        } else if (t.remaining > 0) score += Math.min(1, known / t.remaining);
      }
      if (blocked) continue;
      const protein = map.protein ?? 0;
      options.push({
        names: parts.map((p) => p.name),
        calories,
        protein,
        nutrients: map,
        risks,
        estimated: parts.some((p) => p.estimated),
        score: score / Math.max(calories, 1),
        after: remaining
          ? {
              calories: remaining.calories - calories,
              protein: round(remaining.protein - protein),
            }
          : null,
      });
    }
  return options
    .sort(
      (a, b) =>
        a.risks.length - b.risks.length ||
        b.score - a.score ||
        a.names.length - b.names.length ||
        a.calories - b.calories,
    )
    .slice(0, 5)
    .map(({ score, ...idea }) => idea);
}
