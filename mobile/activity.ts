// How a day's activity counts toward its calories, shared by the app and the Worker.
export const levels = ["lower", "standard", "higher"] as const;
export type Level = (typeof levels)[number];
export type Activity = {
  // New each time it's turned on. A phone sends only for the one it was asked about.
  id: string;
  level: Level;
  // What activity adds today. null means no reading yet, which isn't zero.
  calories: number | null;
  // The base goal plus that.
  goal: number;
};
// Active energy that Health returned for the day: from workouts with distance, and
// all the rest. null means nothing could be read, whatever the reason.
export type Reading = { moving: number; other: number };

// What part of it counts. Lower is for losing weight, Standard for maintaining and
// Higher for full fuel. These are judgment, except that a study of 1,754 adults found
// about 72% of extra activity adds to the day's burn (PMC8551017).
export const share = {
  lower: { moving: 0.7, other: 0.4 },
  standard: { moving: 0.9, other: 0.5 },
  higher: { moving: 1, other: 0.6 },
};
// Steps of 10, because a Watch's calories are often far off. `keepGoals` in
// worker/diary.ts does the same in SQL.
export const credit = (r: Reading, level: Level) =>
  Math.round(
    (r.moving * share[level].moving + r.other * share[level].other) / 10,
  ) * 10;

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
  if (
    now.calories === null ||
    Math.abs(credit(reading, now.level) - now.calories) >=
      (last.minutes < 10 ? 100 : 30)
  )
    return {
      moving: Math.round(reading.moving),
      other: Math.round(reading.other),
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
    ...(d.activity?.calories && { activity: d.activity.calories }),
  },
  calories: d.calories,
  protein: d.protein,
  targets: d.targets,
});

// The app snapshot and the widget endpoint must agree on the last overdue reminder.
export function widgetHeader(
  entries: readonly unknown[],
  slots: { missing: boolean; name: string; remindAt: string }[] = [],
) {
  return {
    hasEntries: entries.length > 0,
    missingSlots: slots
      .filter((s) => s.missing)
      .sort((a, b) => a.remindAt.localeCompare(b.remindAt))
      .map((s) => s.name),
  };
}
