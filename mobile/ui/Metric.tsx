import React from "react";
import { View, Text } from "react-native";
import type { Activity } from "../activity";
import { activityParts, activityText } from "./ActivityChoice";
import { useTheme } from "./Theme";
import {
  catalog,
  shown,
  shownGap,
  shownTotal,
  round,
  status,
  type Direction,
  type Nutrient,
} from "../nutrients";
export function wakingFraction(zone: string, wake = "07:00", sleep = "23:00") {
  const time = new Intl.DateTimeFormat("en-GB", {
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  }).format(new Date());
  const minutes = (v: string) =>
    Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
  return Math.max(
    0,
    Math.min(
      1,
      (minutes(time) - minutes(wake)) / (minutes(sleep) - minutes(wake)),
    ),
  );
}
export function Metric({
  marker,
  value,
  goal,
  nutrient,
  direction = "max",
  unknown = 0,
  activity,
}: {
  value: number;
  goal: number;
  nutrient?: Nutrient;
  direction?: Direction;
  unknown?: number;
  // The part of the goal that the day's activity added.
  activity?: Activity | null;
  marker: number;
}) {
  const theme = useTheme();
  const { s, amber, mint, stack } = theme;
  const color = nutrient ? mint : amber,
    unit = nutrient ? catalog[nutrient][1] : "kcal",
    pace = nutrient ? round(goal * marker) : Math.round(goal * marker),
    state = status(direction, value, goal, pace, unknown);
  const added =
    activity?.calories == null
      ? []
      : activityParts(activity).map((p) => ({ ...p, color: theme[p.color] }));
  // Each part of the goal fills as the day's food reaches it, so its color stays visible.
  let start = 0;
  const parts = [
    { kcal: goal - (activity?.calories ?? 0), color, id: "day-base" },
    ...added.filter((p) => p.kcal).map((p) => ({ ...p, id: "day-activity" })),
  ].map((p) => {
    const eaten = Math.min(1, Math.max(0, (value - start) / p.kcal));
    start += p.kcal;
    return { ...p, eaten };
  });
  return (
    <View style={{ gap: 9 }}>
      <View style={s.group}>
        <Text style={[s.bold, { color: "white" }]}>
          {nutrient ? catalog[nutrient][0] : "Calories"} · {direction}
        </Text>
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {shownTotal(value, unit, unknown)} / {shown(goal, unit)} {unit}
        </Text>
      </View>
      {activity && (
        <Text
          accessibilityLabel={activityText(activity)}
          style={[s.small, { color: "#ffffffde" }]}
        >
          {activityText(activity).split(" + ")[0]}
          {added.map((p) => (
            <Text key={p.color}>
              {" + "}
              <Text style={{ color: p.color }}>●</Text>
              {"\u00a0" + p.text.replace(/ /g, "\u00a0")}
            </Text>
          ))}
        </Text>
      )}
      <View style={s.track}>
        <View style={{ flexDirection: "row", gap: 2 }}>
          {parts.map((p) => (
            <View
              key={p.color}
              testID={p.id}
              style={{
                // Below 1 in all, flex would leave part of the bar empty.
                flex: (p.kcal / goal) * 100,
                height: 9,
                borderRadius: 6,
                backgroundColor:
                  p.id === "day-base" ? "#ffffff25" : p.color + "99",
              }}
            >
              <View
                style={{
                  backgroundColor: p.color,
                  height: 9,
                  borderRadius: 6,
                  width: (p.eaten * 100 + "%") as `${number}%`,
                }}
              />
            </View>
          ))}
        </View>
        <View
          style={{
            position: "absolute",
            height: 17,
            width: 3,
            top: -4,
            borderRadius: 2,
            backgroundColor: "white",
            left: (marker * 100 + "%") as `${number}%`,
            marginLeft: -1.5,
          }}
        />
      </View>
      <Text style={[s.small, { color: "#ffffffde" }]}>
        {nutrient ? "At this intake" : "By now"} ·{" "}
        {shown(nutrient ? goal * marker : pace, unit)} {unit} ·{" "}
        {state === "met" ? "✓ Met" : state}
        {!!unknown &&
          " · " +
            unknown +
            (unknown === 1 ? " meal unknown" : " meals unknown")}
      </Text>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "baseline",
          gap: 6,
        }}
      >
        <Text
          style={[s.h, { fontSize: nutrient ? 27 : stack ? 30 : 43, color }]}
        >
          {unknown || state === "met"
            ? shownTotal(value, unit, unknown)
            : shownGap(goal, value, unit)}
        </Text>
        <Text style={[s.bold, { color }]}>
          {unit}{" "}
          {unknown
            ? "known"
            : state === "met"
              ? "logged"
              : value > goal
                ? "over"
                : "left"}
        </Text>
      </View>
    </View>
  );
}
