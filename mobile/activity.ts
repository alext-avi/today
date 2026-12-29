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
export const share = { moving: 0.9, other: 0.5 };
const scale = { lower: 0.75, standard: 1, higher: 1.1 };
export const measured = (r: Reading) =>
  Math.round(r.moving * share.moving + r.other * share.other);
// Steps of 10, because a Watch's calories are often far off.
export const credit = (measured: number, level: Level) =>
  Math.round((measured * scale[level]) / 10) * 10;
export const percent = (level: Level) =>
  [share.moving, share.other].map((s) => Math.round(s * scale[level] * 100));

// What to send, or undefined to stay quiet. Every total sent is a database write
// and perhaps a widget refresh, so small changes wait ten minutes. `last` is this
// phone's own last send, and `mine` whether that was for this day.
export function toSend(
  reading: Reading | null,
  now: Pick<Activity, "level" | "calories"> | null | undefined,
  last: { mine: boolean; minutes: number },
) {
  if (!now) return;
  // Withdraw only what this phone sent. Another phone may be able to read Health.
  if (!reading) return now.calories !== null && last.mine ? null : undefined;
  const next = measured(reading);
  if (
    now.calories === null ||
    Math.abs(credit(next, now.level) - now.calories) >=
      (last.minutes < 10 ? 100 : 30)
  )
    return next;
}

// What places that only show the day get: one calorie goal, activity included.
export const asShown = <G extends { calories: number }, T>(d: {
  day: string;
  zone: string;
  asOf: string;
  goals: G | null;
  activity?: Activity | null;
  calories: number;
  protein: number;
  targets: T;
}) => ({
  day: d.day,
  zone: d.zone,
  asOf: d.asOf,
  goals: d.goals && {
    ...d.goals,
    calories: d.activity?.goal ?? d.goals.calories,
  },
  calories: d.calories,
  protein: d.protein,
  targets: d.targets,
});
