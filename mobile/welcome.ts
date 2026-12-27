// Rules and wording for the welcome flow, kept free of React so node can test them.
import type { Today } from "./diary";
import type { Target } from "./nutrients";

// proteinGoal is what the diary held when the screen opened.
export type GoalFields = {
  calories: string;
  protein: string;
  wake: string;
  sleep: string;
  proteinGoal: Pick<Target, "amount" | "direction" | "pinned"> | null;
};
const amount = (s: string) => Number(s.trim().replace(",", "."));

export function startingGoals(
  today: Pick<Today, "goals" | "targets">,
): GoalFields {
  const { calories, wake, sleep } = today.goals ?? {};
  const protein = today.targets?.find((t) => t.key === "protein");
  return {
    calories: calories ? String(calories) : "",
    protein: String(protein?.amount ?? ""),
    wake: wake ?? "07:00",
    sleep: sleep ?? "23:00",
    proteinGoal: protein
      ? {
          amount: protein.amount,
          direction: protein.direction,
          pinned: protein.pinned,
        }
      : null,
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

export type GoalWrite =
  | {
      action: "set_goals";
      input: { calories: number; wake?: string; sleep?: string };
    }
  | {
      action: "set_target";
      input: Pick<Target, "key" | "amount" | "direction" | "pinned">;
    }
  | { action: "remove_target"; input: { key: "protein" } };

// The writes that turn `start` into `f`, or null while something needs correcting.
// Send edited values only, so goals this screen doesn't show and changes made
// elsewhere survive. A set_goals target list would delete every other target.
export function goalWrites(start: GoalFields, f: GoalFields) {
  if (
    !validCalories(f.calories) ||
    !validProtein(f.protein) ||
    !validHours(f.wake, f.sleep)
  )
    return null;
  const writes: GoalWrite[] = [];
  const hours = f.wake !== start.wake || f.sleep !== start.sleep;
  if (hours || Number(f.calories) !== Number(start.calories))
    writes.push({
      action: "set_goals",
      input: {
        calories: Number(f.calories),
        ...(hours ? { wake: f.wake, sleep: f.sleep } : {}),
      },
    });
  const next = f.protein.trim() ? amount(f.protein) : null;
  const { proteinGoal } = start;
  if (next === null) {
    if (proteinGoal)
      writes.push({ action: "remove_target", input: { key: "protein" } });
  } else if (next !== proteinGoal?.amount)
    writes.push({
      action: "set_target",
      input: {
        key: "protein",
        direction: proteinGoal?.direction ?? "min",
        pinned: proteinGoal?.pinned ?? true,
        amount: next,
      },
    });
  return writes;
}

// The starting point once `f` is saved, for someone who goes back a screen.
export function afterSave(start: GoalFields, f: GoalFields): GoalFields {
  const { direction = "min", pinned = true } = start.proteinGoal ?? {};
  return {
    ...f,
    proteinGoal: f.protein.trim()
      ? { amount: amount(f.protein), direction, pinned }
      : null,
  };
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
