// Canonical wire units. Keep this module free of native and server imports.
export const catalog = {
  protein: ["Protein", "g"],
  fiber: ["Fiber", "g"],
  carbohydrate: ["Carbohydrate", "g"],
  fat: ["Fat", "g"],
  saturatedFat: ["Saturated fat", "g"],
  sugar: ["Sugar", "g"],
  addedSugar: ["Added sugar", "g"],
  sodium: ["Sodium", "mg"],
  potassium: ["Potassium", "mg"],
  calcium: ["Calcium", "mg"],
  iron: ["Iron", "mg"],
  vitaminD: ["Vitamin D", "µg"],
} as const;
export type Nutrient = keyof typeof catalog;
export const keys = Object.keys(catalog) as Nutrient[];
// A name inside a sentence: "vitamin D", not "vitamin d".
export const inline = (name: string) => name[0].toLowerCase() + name.slice(1);
export type Values = Partial<Record<Nutrient, number>>;
export type Direction = "min" | "max";
export type Target = {
  key: Nutrient;
  amount: number;
  direction: Direction;
  total: number;
  unknown: number;
  remaining: number;
  pace: number | null;
  status: string;
  pinned: boolean;
};
export const round = (v: number) => Math.round(v * 1000) / 1000;
// Rounded twice, because a computed 14.5 can be 14.499999999999998.
const whole = (v: number) => Math.round(round(v));
// An amount as people read it. Grams are whole. mg and µg stay exact, because 1.4 mg of
// iron isn't 1. Never store or compare this. Pace.swift matches it.
export function shown(value: number, unit: string) {
  const v = unit === "g" ? whole(value) : round(value);
  return value > 0 && !v ? "<1" : v.toLocaleString("en-US");
}
// A total. With unknown amounts it's at least that, so it rounds down.
export function shownTotal(value: number, unit: string, unknown: number) {
  return shown(
    unknown && unit === "g" ? Math.floor(round(value)) : value,
    unit,
  );
}
// What's left or over. From 1 g up it adds up with the two amounts shown beside it.
export function shownGap(goal: number, value: number, unit: string) {
  if (unit !== "g") return shown(Math.abs(goal - value), unit);
  const exact = round(Math.abs(goal - value));
  if (exact < 1) return exact ? "<1" : "0";
  return shown(Math.abs(whole(goal) - whole(value)), unit);
}
export function status(
  direction: Direction,
  total: number,
  goal: number,
  pace: number | null,
  unknown: number,
) {
  if (direction === "min")
    return total >= goal
      ? "met"
      : unknown
        ? "incomplete"
        : pace !== null && total < pace
          ? "behind"
          : "on pace";
  return total > goal
    ? "over"
    : total >= goal * 0.8 || (pace !== null && total > pace)
      ? "nearing"
      : unknown
        ? "incomplete"
        : "within";
}
