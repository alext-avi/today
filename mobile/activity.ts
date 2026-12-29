// How a day's activity counts toward its calories, shared by the app and the Worker.
export const levels = ["lower", "standard", "higher"] as const;
export type Level = (typeof levels)[number];
export type Activity = {
  level: Level;
  // What activity adds today. null means no reading yet, which isn't zero.
  calories: number | null;
  // The base goal plus that.
  goal: number;
};
// Active energy that Health returned for the day: from workouts with distance, and
// all the rest. null means nothing could be read, whatever the reason.
export type Reading = { moving: number; other: number };

// Starting points, not findings from research. Higher stays under 100%.
const share = { moving: 0.9, other: 0.5 };
const scale = { lower: 0.75, standard: 1, higher: 1.1 };
export const measured = (r: Reading) =>
  Math.round(r.moving * share.moving + r.other * share.other);
// Steps of 10, because a Watch's calories are often far off.
export const credit = (measured: number, level: Level) =>
  Math.round((measured * scale[level]) / 10) * 10;
export const percent = (level: Level) =>
  [share.moving, share.other].map((s) => Math.round(s * scale[level] * 100));

// What to send, or undefined to stay quiet. Every total sent is a database write
// and perhaps a widget refresh.
export function toSend(
  reading: Reading | null,
  now: Pick<Activity, "level" | "calories"> | null | undefined,
) {
  if (!now) return;
  if (!reading) return now.calories === null ? undefined : null;
  const next = measured(reading);
  if (
    now.calories === null ||
    Math.abs(credit(next, now.level) - now.calories) >= 30
  )
    return next;
}

// What places that only show the day get: one calorie goal, activity included.
export function asShown<
  G extends { calories: number },
  T extends {
    day: string;
    zone: string;
    asOf: string;
    goals: G | null;
    activity?: Activity | null;
    calories: number;
    protein: number;
    targets?: unknown;
  },
>({
  day,
  zone,
  asOf,
  goals,
  activity,
  calories,
  protein,
  targets,
}: T): Pick<
  T,
  "day" | "zone" | "asOf" | "goals" | "calories" | "protein" | "targets"
> {
  return {
    day,
    zone,
    asOf,
    goals: goals && { ...goals, calories: activity?.goal ?? goals.calories },
    calories,
    protein,
    targets,
  };
}
