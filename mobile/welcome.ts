// Rules and wording for the welcome flow, kept free of React so node can test them.
import type { Access, Today } from "./diary";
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

export type GoalPatch = {
  calories?: number;
  wake?: string;
  sleep?: string;
  protein?: number | null;
};

// Omit untouched fields. In particular, moving bedtime must never resubmit
// an old calorie goal, and editing protein must preserve its direction and pin.
export function goalPatch(start: GoalFields, f: GoalFields): GoalPatch | null {
  if (
    !validCalories(f.calories) ||
    !validProtein(f.protein) ||
    !validHours(f.wake, f.sleep)
  )
    return null;
  const patch: GoalPatch = {};
  if (Number(f.calories) !== Number(start.calories))
    patch.calories = Number(f.calories);
  if (f.wake !== start.wake) patch.wake = f.wake;
  if (f.sleep !== start.sleep) patch.sleep = f.sleep;
  const protein = f.protein.trim() ? amount(f.protein) : null;
  if (protein !== (start.proteinGoal?.amount ?? null)) patch.protein = protein;
  return patch;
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
  if (watch === "installed") return "✓ nackly is installed on your Apple Watch";
  if (watch === "paired")
    return "Watch paired. nackly isn’t installed on it yet";
  if (watch === "none") return "No Apple Watch is paired with this iPhone";
  return "Couldn’t check your Apple Watch";
}
export function widgetText(count: number | null) {
  if (count === null) return "Couldn’t check your widgets";
  if (!count) return "No nackly widget on this iPhone yet";
  return `✓ ${count} nackly widget${count === 1 ? "" : "s"} on this iPhone`;
}
export function exportText(access: Connections["healthExport"]) {
  if (access === "allowed") return "✓ Health lets nackly save calories";
  if (access === "denied")
    return "Health is blocking nackly. Allow it in the Health app under Sharing";
  if (access === "undecided") return "Health hasn’t asked for permission yet";
  return "Couldn’t check Health permission";
}

export const shortDate = (at: number) =>
  new Date(at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
// A key only shows that it was made and used, not that a chat app has it.
export function chatText(access: Access[] | null, now = Date.now()) {
  if (!access) return "Couldn’t check your chat apps";
  const all = access
    .filter((a) => a.kind !== "session")
    .sort((a, b) => b.usedAt - a.usedAt);
  const live = all.filter((a) => !a.expiresAt || a.expiresAt > now);
  // Clients name themselves, so a name can't be allowed to add its own line.
  const name = (a: Access) => a.name.replace(/[\s\p{C}]+/gu, " ").trim();
  // A script key doesn't renew a chat client's expired grant. Only suppress
  // the reconnect hint when that same client already has a live grant.
  const connected = new Set(
    live.filter((a) => a.kind === "connection").map(name),
  );
  const ended = all.find(
    (a) =>
      a.kind === "connection" &&
      a.expiresAt != null &&
      a.expiresAt <= now &&
      !connected.has(name(a)),
  );
  const lines = live.slice(0, 3).map(
    (a) =>
      (a.kind === "connection"
        ? `✓ ${name(a)} is connected`
        : `Secret key “${name(a)}”`) +
      (a.write ? "" : " · Read only, so it can’t log meals") +
      // Use in the first hour isn't recorded, so don't call it unused.
      (a.usedAt > a.createdAt
        ? ` · Last used ${shortDate(a.usedAt)}`
        : ` · Added ${shortDate(a.createdAt)}`),
  );
  if (live.length > 3) lines.push(`and ${live.length - 3} more`);
  if (ended) lines.push(`${name(ended)}’s access has ended. Connect it again`);
  return lines.join("\n") || "No chat app is connected yet";
}
// Neither company documents adding a custom server from its phone app, and both rename
// these menus often. Sources: claude.com/docs/connectors/custom/remote-mcp and
// OpenAI's help article 12584461.
export const chatApps = [
  {
    name: "Claude",
    steps: [
      "On a computer, open claude.ai/customize/connectors and sign in.",
      "Choose Add, then Add custom connector. Paste the address, choose Continue, then Add.",
      "Choose Connect, then Continue with Apple. Use the same Apple Account as in this app.",
    ],
    note: "It then works in the Claude app on your iPhone too. Free accounts can have one custom connector. On a Team or Enterprise plan, an owner adds it first.",
  },
  {
    name: "ChatGPT",
    steps: [
      "On a computer, open chatgpt.com/plugins and sign in.",
      "Choose +, then Add custom MCP server. Name it nackly, paste the address and choose OAuth if it asks how to sign in.",
      "Tick “I understand and want to continue,” then choose Create as a plugin. When asked, choose Continue with Apple and use the same Apple Account as in this app.",
      "Install the plugin. In a new chat, type @ and pick nackly.",
    ],
    note: "Missing meal or nutrient tools? Open nackly in Plugins (it’s called Today if you added it before the new name), select Refresh, then start a new chat. OpenAI offers this on the web only, for Business, Enterprise and Edu plans. On Business, an admin or owner has to add it. On the others, an admin may need to allow it.",
  },
];
export const sampleMeal =
  "I had two eggs and sourdough for breakfast. Log it as an estimate.";

// test/welcome.test.mjs checks these against the native targets.
export const phrases = [
  {
    title: "Log food",
    say: [
      "Log a meal in nackly",
      "Log a favorite in nackly",
      "Save a favorite in nackly",
    ],
  },
  {
    title: "Check progress",
    say: ["Check my calorie pace in nackly", "Check my protein pace in nackly"],
  },
  { title: "Change a goal", say: ["Set a target in nackly"] },
];
export const complications = ["Calorie pace", "Protein pace", "Daily target"];
