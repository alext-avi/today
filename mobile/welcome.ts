// Rules and wording for the welcome flow, kept free of React so node can test them.
import type { Today } from "./diary";
import type { Target } from "./nutrients";

export type GoalFields = {
  calories: string;
  protein: string;
  wake: string;
  sleep: string;
};
type Goal = Pick<Target, "key" | "amount" | "direction" | "pinned">;
type Known = Pick<Today, "goals" | "targets"> | null;
const amount = (s: string) => Number(s.trim().replace(",", "."));
const proteinOf = (today: Known) =>
  today?.targets?.find((t) => t.key === "protein");

export function startingGoals(today: Known): GoalFields {
  const { calories, wake, sleep } = today?.goals ?? {};
  return {
    calories: calories ? String(calories) : "",
    protein: String(proteinOf(today)?.amount ?? ""),
    wake: wake ?? "07:00",
    sleep: sleep ?? "23:00",
  };
}
export const validHours = (wake: string, sleep: string) =>
  [wake, sleep].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) &&
  wake < sleep;
export const validCalories = (s: string) =>
  /^\d+$/.test(s.trim()) && Number(s) > 0 && Number(s) <= 50000;
// Protein is optional. Blank means no protein target.
export const validProtein = (s: string) =>
  !s.trim() ||
  (/^\d+(?:[.,]\d{1,3})?$/.test(s.trim()) &&
    amount(s) > 0 &&
    amount(s) <= 1000000);

// The body for set_goals, or null while something needs correcting. A target list
// replaces every stored target, so send one only when protein changed and carry
// the targets this screen does not show.
export function goalRequest(today: Known, f: GoalFields) {
  if (
    !validCalories(f.calories) ||
    !validProtein(f.protein) ||
    !validHours(f.wake, f.sleep)
  )
    return null;
  const body = {
    calories: Number(f.calories),
    wake: f.wake,
    sleep: f.sleep,
  };
  const stored = proteinOf(today);
  const next = f.protein.trim() ? amount(f.protein) : undefined;
  if (next === stored?.amount) return body;
  const targets = (today?.targets ?? []).flatMap<Goal>(
    ({ key, amount, direction, pinned }) =>
      key !== "protein"
        ? [{ key, amount, direction, pinned }]
        : next
          ? [{ key, amount: next, direction, pinned }]
          : [],
  );
  if (next && !stored)
    targets.push({
      key: "protein",
      amount: next,
      direction: "min",
      pinned: true,
    });
  return { ...body, targets };
}

// null always means the app could not check, never that something is missing.
export type Connections = {
  watch: "none" | "paired" | "installed" | null;
  widgets: number | null;
  healthExport: "undecided" | "denied" | "allowed" | null;
};
export const unknown: Connections = {
  watch: null,
  widgets: null,
  healthExport: null,
};
export function watchText(watch: Connections["watch"]) {
  if (watch === "installed") return "✓ Today is installed on your Apple Watch";
  if (watch === "paired")
    return "Watch paired. Today isn’t installed on it yet";
  if (watch === "none") return "No Apple Watch is paired with this iPhone";
  return "Couldn’t check your Apple Watch";
}
export function widgetText(count: number | null) {
  if (count === null) return "Couldn’t check your widgets";
  if (!count) return "No Today widget on this iPhone yet";
  return `✓ ${count} Today widget${count === 1 ? "" : "s"} on this iPhone`;
}
export function exportText(access: Connections["healthExport"]) {
  if (access === "allowed") return "✓ Health lets Today save calories";
  if (access === "denied")
    return "Health is blocking Today. Allow it in the Health app under Sharing";
  if (access === "undecided") return "Health hasn’t asked for permission yet";
  return "Couldn’t check Health permission";
}

// test/welcome.test.mjs checks these against the native targets.
export const phrases = [
  {
    title: "Log food",
    say: [
      "Log a meal in Today",
      "Log a favorite in Today",
      "Save a favorite in Today",
    ],
  },
  {
    title: "Check progress",
    say: ["Check my calorie pace in Today", "Check my protein pace in Today"],
  },
  { title: "Change a goal", say: ["Set a target in Today"] },
];
export const complications = ["Calorie pace", "Protein pace", "Daily target"];
