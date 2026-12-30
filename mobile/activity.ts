// How a day's activity counts toward its calories, shared by the app and the Worker.
export const levels = ["lower", "standard", "higher"] as const;
export type Level = (typeof levels)[number];
export type Activity = {
  // New each time it's turned on. A phone sends only for the one it was asked about.
  id: string;
  level: Level;
  // What activity adds today. null means no reading yet, which isn't zero.
  calories: number | null;
  // The part of `calories` that came from workouts. Missing in an older saved diary.
  workouts?: number | null;
  // The base goal plus that.
  goal: number;
};
// Active energy that Health returned for the day: from workouts with distance, and
// all the rest. `training` is the part of `other` from workouts without distance, such
// as strength, which older apps don't send. null means nothing could be read, whatever
// the reason.
export type Reading = { moving: number; other: number; training?: number };

// What part of it counts. Lower is for losing weight, Standard for maintaining and
// Higher for full fuel. These are judgment, except that a study of 1,754 adults found
// about 72% of extra activity adds to the day's burn (PMC8551017).
export const share = {
  lower: { moving: 0.7, other: 0.4 },
  standard: { moving: 0.9, other: 0.5 },
  higher: { moving: 1, other: 0.6 },
};
// Steps of 10, because a Watch's calories are often far off.
export const credit = (r: Reading, level: Level) =>
  Math.round(
    (r.moving * share[level].moving + r.other * share[level].other) / 10,
  ) * 10;
// The part of that from workouts of any kind.
export const workoutCredit = (r: Reading, level: Level) =>
  credit(
    { moving: r.moving, other: Math.min(r.training ?? 0, r.other) },
    level,
  );

// What to send, or undefined to stay quiet. Every total sent is a database write
// and perhaps a widget refresh, so small changes wait ten minutes. `last` is this
// phone's own last send, and `mine` whether that was for this day.
export function toSend(
  reading: Reading | null,
  now: Pick<Activity, "level" | "calories" | "workouts"> | null | undefined,
  last: { mine: boolean; minutes: number },
) {
  if (!now) return;
  // Withdraw only what this phone sent. Another phone may be able to read Health.
  if (!reading) return now.calories !== null && last.mine ? null : undefined;
  // A workout that arrives after its energy changes only the split.
  const workouts = workoutCredit(reading, now.level);
  if (
    now.calories === null ||
    Math.max(
      Math.abs(credit(reading, now.level) - now.calories),
      Math.abs(workouts - (now.workouts ?? workouts)),
    ) >= (last.minutes < 10 ? 100 : 30)
  )
    return {
      moving: Math.round(reading.moving),
      other: Math.round(reading.other),
      training: Math.round(reading.training ?? 0),
    };
}

// What places that only show the day get: one calorie goal, activity included, and how
// much of it is activity, for their bars.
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
  ...(d.activity?.calories && {
    activity: {
      calories: d.activity.calories,
      workouts: d.activity.workouts ?? 0,
    },
  }),
});
