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
