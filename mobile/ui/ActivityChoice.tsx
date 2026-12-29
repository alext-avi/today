import React, { useState } from "react";
import { Text, View } from "react-native";
import { levels, percent, type Activity, type Level } from "../activity";
import { validCalories } from "../welcome";
import { Button, Field } from "./Controls";
import { useTheme } from "./Theme";

const names = { lower: "Lower", standard: "Standard", higher: "Higher" };
// What a day's activity adds, for beside the calorie goal.
export function activityText({ calories, goal }: Activity) {
  if (calories === null) return "Activity isn’t included yet";
  const n = (v: number) => v.toLocaleString("en-US");
  return `${n(goal - calories)} base + about ${n(calories)} from activity`;
}

// Turns activity on, off, up or down. Used in setup and in Settings.
export function ActivityChoice({
  goal,
  activity,
  connected,
  busy,
  save,
}: {
  // The base goal, or null when none is set.
  goal: number | null;
  activity: Activity | null;
  // Whether this iPhone reads Apple Health for it. A chat app or another phone may
  // have turned activity on.
  connected: boolean;
  busy: boolean;
  // Asks for Health access first when turning it on.
  save: (level: Level | "off", calories?: number) => void;
}) {
  const { s } = useTheme();
  const [base, setBase] = useState(goal ? String(goal) : "");
  const [level, setLevel] = useState<Level>("standard");
  if (!goal)
    return (
      <Text style={s.body}>
        Set a calorie goal first. Then you can add your activity to it.
      </Text>
    );
  const chosen = activity?.level ?? level;
  const [moving, other] = percent(chosen);
  return (
    <>
      {!activity && (
        <>
          <Field
            label="Goal for a day you barely move · kcal"
            numeric
            value={base}
            set={setBase}
          />
          <Text style={s.small}>
            Don’t use a maintenance number. It usually includes normal movement,
            which would then count twice.
          </Text>
        </>
      )}
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        {levels.map((l) => (
          <Button
            key={l}
            text={(l === chosen ? "✓ " : "") + names[l]}
            checked={l === chosen}
            muted={l !== chosen}
            disabled={busy}
            press={() => (activity ? l !== chosen && save(l) : setLevel(l))}
          />
        ))}
      </View>
      <Text style={s.small}>
        {`Adds ${moving}% of active calories from runs, walks, rides and other workouts with distance, and ${other}% of everything else.`}
      </Text>
      {activity ? (
        <>
          <Text accessibilityLiveRegion="polite" style={s.bold}>
            {activityText(activity)}
          </Text>
          <Text style={s.small}>
            {!connected
              ? "This iPhone isn’t reading Apple Health, so it can’t send your activity."
              : activity.calories === null
                ? "Today found no activity in Apple Health. iOS doesn’t say why. To check, open the Health app, tap your picture, then Apps, then Today, and allow Active Energy and Workouts."
                : "Missing a workout? Open the Health app, tap your picture, then Apps, then Today, and allow Active Energy and Workouts."}
          </Text>
          {!connected && (
            <Button
              text="Read activity on this iPhone"
              disabled={busy}
              press={() => save(activity.level)}
            />
          )}
          <Button
            muted
            text="Stop counting activity"
            disabled={busy}
            press={() => save("off")}
          />
        </>
      ) : (
        <>
          <Text style={s.small}>
            iOS asks for your active energy and workouts next. Today’s server
            gets one total for the day, never your workouts.
          </Text>
          <Button
            text="Count my activity"
            disabled={busy || !validCalories(base)}
            press={() => save(level, Number(base))}
          />
        </>
      )}
    </>
  );
}
