// How much of a food someone had. The reference never changes with the amount, so
// repeated changes can't add up rounding. Keep this free of native and server imports.
import { keys, round, type Values } from "./nutrients.ts";

export const units = [
  "serving",
  "item",
  "egg",
  "slice",
  "piece",
  "bowl",
  "cup",
  "g",
  "oz",
  "mL",
];
// Presets are shortcuts. Other names are labels local to a food, never conversions.
export type Unit = string;
export function validUnit(value: unknown): value is Unit {
  return (
    typeof value === "string" &&
    value.length <= 32 &&
    /^\p{L}[\p{L}\p{M}]*(?:[ ’'-]\p{L}[\p{L}\p{M}]*)*$/u.test(value)
  );
}
export type Portion = {
  amount: number;
  unit: Unit;
  // What the nutrition was given for, in the same unit, such as 100 g.
  reference: { amount: number; calories: number; nutrients: Values };
};
const fine = (unit: Unit) => unit === "g" || unit === "mL";
export const usual = (unit: Unit) => (fine(unit) ? 100 : 1);
// One tap on − or +. Null when there would be nothing left, which isn't a removal.
export function stepped(amount: number, unit: Unit, direction: 1 | -1) {
  const next = round(amount + direction * (fine(unit) ? 5 : 0.5));
  return next > 0 ? next : null;
}
export const unitName = (unit: Unit, amount: number) =>
  amount > 1 && units.includes(unit) && !fine(unit) && unit !== "oz"
    ? unit + "s"
    : unit;
export const servingText = (p: Pick<Portion, "amount" | "unit">) =>
  p.amount + " " + unitName(p.unit, p.amount);
export function scaled({ amount, reference }: Portion) {
  // In whole thousandths, because 11 * 0.3 / 0.2 comes out just below 16.5.
  const whole = (v: number) => Math.round(v * 1000);
  const scale = (v: number) => (v * whole(amount)) / whole(reference.amount);
  const nutrients: Values = {};
  for (const k of keys) {
    const v = reference.nutrients[k];
    if (v !== undefined) nutrients[k] = round(scale(v));
  }
  return { calories: Math.round(scale(reference.calories)), nutrients };
}
type Food = { serving: string; calories: number; nutrients: Values };
// Whether the portion still describes the food. Older clients change only the food.
export function describes(portion: Portion, food: Food) {
  const { calories, nutrients } = scaled(portion);
  return (
    servingText(portion) === food.serving &&
    calories === food.calories &&
    keys.every((k) => nutrients[k] === food.nutrients[k])
  );
}
// Normalize familiar spellings only. Preserve arbitrary unit names verbatim.
export function servingAmount(serving: string) {
  const [, number, label] =
    /^(\d{1,7}(?:\.\d{1,3})?) *(.+)$/u.exec(serving.trim()) ?? [];
  const amount = Number(number);
  if (!amount || amount > 1000000 || !validUnit(label)) return null;
  const word = label.toLowerCase();
  const preset = units.find((u) =>
    [u, unitName(u, 2)].some((name) => name.toLowerCase() === word),
  );
  const unit =
    preset ?? (word === "portion" || word === "portions" ? "serving" : label);
  return { amount, unit };
}
export function readServing(food: Food): Portion | null {
  const measured = servingAmount(food.serving);
  if (!measured) return null;
  const { amount, unit } = measured;
  const { calories, nutrients } = food;
  return { amount, unit, reference: { amount, calories, nutrients } };
}
