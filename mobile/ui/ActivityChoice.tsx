import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { levels, share, type Activity, type Level } from "../activity";
import { validCalories } from "../welcome";
import { Button, Field } from "./Controls";
import { useTheme } from "./Theme";

const names = {
  lower: ["Lower", "Losing weight"],
  standard: ["Standard", "Maintaining"],
  higher: ["Higher", "Full fuel"],
};
const n = (v: number) => v.toLocaleString("en-US");
// Amounts come in steps of 10, and a small one isn't none.
const amount = (v: number) => (v ? n(v) : "less than 10");
type Added = Pick<Activity, "calories" | "workouts">;
// What activity adds, workouts last, each with its color in the palette. Without
// workouts, or with an older saved diary, it is one part.
export function activityParts({ calories, workouts }: Added) {
  const other = (calories ?? 0) - (workouts ?? 0);
  const parts: {
    kcal: number;
    text: string;
    color: "movement" | "workouts";
  }[] = [
    {
      kcal: other,
      text: `${amount(other)} ${workouts ? "movement" : "activity"}`,
      color: "movement",
    },
    {
      kcal: workouts ?? 0,
      text: `${n(workouts ?? 0)} workouts`,
      color: "workouts",
    },
  ];
  return workouts ? parts.filter((p) => p.kcal) : parts.slice(0, 1);
}
// How the day's calorie goal is made up.
export const activityText = (a: Activity) =>
  a.calories === null
    ? "Activity isn’t included yet"
    : [
        `${n(a.goal - a.calories)} base`,
        ...activityParts(a).map((p) => p.text),
      ].join(" + ");

// The base and the activity as parts of one bar. Without a reading, activity has no
// color and is drawn as an outline.
function DayBar({ base, added }: { base: number; added: Added | null }) {
  const theme = useTheme();
  const { s, green, dim } = theme;
  const activity: { kcal: number; text: string; color?: string }[] =
    added?.calories == null
      ? [{ kcal: base / 4, text: "activity" }]
      : activityParts(added).map((p) => ({ ...p, color: theme[p.color] }));
  const parts = [
    { kcal: base, text: `${n(base)} base`, color: green },
    ...activity,
  ];
  return (
    <View
      accessible
      accessibilityLabel={parts.map((p) => p.text).join(" + ")}
      style={{ gap: 10 }}
    >
      <View style={{ flexDirection: "row", gap: 4, height: 28 }}>
        {parts.map(
          ({ kcal, text, color }, i) =>
            !!kcal && (
              <View
                key={text}
                testID={i ? "bar-activity" : undefined}
                style={{
                  flex: kcal,
                  borderRadius: 8,
                  borderColor: dim,
                  borderWidth: !i ? 0 : color ? 1 : 2,
                  borderStyle: color ? "solid" : "dashed",
                  backgroundColor: color,
                }}
              />
            ),
        )}
      </View>
      <View style={s.row}>
        {parts.map(({ text, color }, i) =>
          color ? (
            <View
              key={text}
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <View
                testID={i ? "dot-activity" : undefined}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  borderColor: dim,
                  borderWidth: i ? 1 : 0,
                  backgroundColor: color,
                }}
              />
              <Text style={s.bold}>{text}</Text>
            </View>
          ) : (
            <Text key={text} style={s.bold}>
              + {text}
            </Text>
          ),
        )}
      </View>
    </View>
  );
}
// An explanation that stays out of the way until someone wants it.
function More({ title, children }: { title: string; children: string }) {
  const { s } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={s.bold}>
          {title} {open ? "−" : "+"}
        </Text>
      </Pressable>
      {open && <Text style={s.body}>{children}</Text>}
    </View>
  );
}

// Whether this iPhone reads Apple Health for it. A chat app or another phone may have
// turned activity on. "failed" is only the last try, for example while locked. "unsent"
// means that the server didn't get what Health has. "waiting" needs no word: nothing went
// wrong yet.
export type Reads = "off" | "waiting" | "failed" | "unsent" | "none";

// Turns activity on, off, up or down. Used in setup and in Settings.
export function ActivityChoice({
  goal,
  activity,
  reading,
  busy,
  save,
  skip,
}: {
  // The base goal, or null when none is set.
  goal: number | null;
  activity: Activity | null;
  reading: Reads;
  busy: boolean;
  // Asks for Health access first when turning it on.
  save: (level: Level | "off", calories?: number) => void;
  // Says no and moves on, in setup.
  skip?: () => void;
}) {
  const { s, ink, soft, green, stack } = useTheme();
  const [base, setBase] = useState(goal ? String(goal) : "");
  const [level, setLevel] = useState<Level>("standard");
  const [from, setFrom] = useState(goal);
  if (goal !== from) {
    setFrom(goal);
    setBase(goal ? String(goal) : "");
  }
  const result = activity ? activityText(activity) : "";
  // iOS has no live regions. Say what changed, but not what was there already.
  const said = useRef(result);
  useEffect(() => {
    if (said.current === result) return;
    said.current = result;
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        result || "Activity isn’t counted",
      );
  }, [result]);
  if (!goal)
    return (
      <Text style={s.body}>
        Set a calorie goal first. Then you can add your activity to it.
      </Text>
    );
  const chosen = activity?.level ?? level;
  const { moving, other } = share[chosen];
  const problem = !activity
    ? ""
    : reading === "off"
      ? "This iPhone isn’t sending your activity."
      : reading === "unsent"
        ? "Couldn’t update your activity. Today will try again."
        : activity.calories !== null || reading === "waiting"
          ? ""
          : reading === "failed"
            ? "Couldn’t read Apple Health. Today will try again."
            : "No activity found in Apple Health yet.";
  const no = skip && !activity && (
    <Button muted text="No thanks" disabled={busy} press={skip} />
  );
  return (
    <>
      {/* With narrow screens or large text, the end of the step is a scroll away. */}
      {stack && no}
      <DayBar
        base={validCalories(base) && !activity ? Number(base) : goal}
        added={activity}
      />
      {!!problem && (
        <Text accessibilityLiveRegion="polite" style={s.bold}>
          {problem}
        </Text>
      )}
      {activity && reading === "off" && (
        <Button
          text="Read activity on this iPhone"
          disabled={busy}
          press={() => save(activity.level)}
        />
      )}
      {!activity && (
        <Field
          label="Base if you barely move, not maintenance · kcal"
          numeric
          value={base}
          set={setBase}
        />
      )}
      <View
        accessibilityRole="radiogroup"
        style={{ flexDirection: stack ? "column" : "row", gap: 8 }}
      >
        {levels.map((l) => {
          const on = l === chosen;
          const color = on ? "white" : ink;
          return (
            <Pressable
              key={l}
              accessibilityRole="radio"
              accessibilityLabel={names[l].join(", ")}
              accessibilityState={{ checked: on, disabled: busy }}
              aria-checked={on}
              disabled={busy}
              onPress={() => (activity ? !on && save(l) : setLevel(l))}
              style={{
                flex: stack ? undefined : 1,
                minHeight: 60,
                padding: 8,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: on ? green : soft,
              }}
            >
              <Text style={[s.bold, { color }]}>
                {(on ? "✓ " : "") + names[l][0]}
              </Text>
              <Text style={[s.small, { color, fontSize: 13 }]}>
                {names[l][1]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {activity ? (
        <Button
          muted
          text="Stop counting activity"
          disabled={busy}
          press={() => save("off")}
        />
      ) : (
        <>
          <Text style={s.small}>Next, iOS asks for Apple Health access.</Text>
          <Button
            text="Count my activity"
            disabled={busy || !validCalories(base)}
            press={() => save(level, Number(base))}
          />
          {!stack && no}
        </>
      )}
      {activity && reading !== "off" && (
        <More title="Missing a workout?">
          In the Health app, tap your picture, then Apps, then Today. Allow
          Active Energy and Workouts. iOS doesn’t tell Today if they’re off.
        </More>
      )}
      <More title="How it works">
        {`${names[chosen][0]} adds ${moving * 100}% of the active calories from runs, walks, rides and other distance workouts, and ${other * 100}% of everything else.\n\nThese are starting points, so let your weight over a few weeks guide you.\n\nA maintenance number already includes normal movement, so it would count twice as a base.\n\nToday’s server gets three totals for the day, about hourly even while Today is closed: active calories from distance workouts, from other workouts, and from everything else. It never gets single workouts, times or routes. Chat apps you connect see what activity added today.`}
      </More>
    </>
  );
}
