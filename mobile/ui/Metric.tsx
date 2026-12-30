import React from "react";
import { View, Text } from "react-native";
import type { Activity } from "../activity";
import { activityText } from "./ActivityChoice";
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
  const { s, amber, mint, stack } = useTheme();
  const color = nutrient ? mint : amber,
    unit = nutrient ? catalog[nutrient][1] : "kcal",
    pace = nutrient ? round(goal * marker) : Math.round(goal * marker),
    state = status(direction, value, goal, pace, unknown);
  const name = nutrient ? catalog[nutrient][0] : "Calories";
  const [base, added] = activity ? activityText(activity).split(" + ") : [];
  const check = state === "met" ? " ✓" : "";
  return (
    <View style={{ gap: 9 }}>
      {nutrient && (
        <Text style={[s.bold, { color: "white" }]}>
          {name}
          {check}
        </Text>
      )}
      <View
        style={[
          s.group,
          !stack && { alignItems: "baseline", flexWrap: "wrap" },
        ]}
      >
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
            {nutrient && unit + " "}
            {unknown
              ? state === "over"
                ? "known, over"
                : "known"
              : state === "met"
                ? "logged"
                : value > goal
                  ? "over"
                  : "left"}
            {!nutrient && check}
          </Text>
        </View>
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {shownTotal(value, unit, unknown)} / {shown(goal, unit)}
          {nutrient && " " + unit}
        </Text>
      </View>
      {activity && (
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {base}
          {!!added && <Text style={{ color: mint }}> + {added}</Text>}
        </Text>
      )}
      <View
        style={s.track}
        accessible
        role="img"
        aria-label={`${name}, ${direction}, ${nutrient ? "at this intake" : "by now"} ${shown(nutrient ? goal * marker : pace, unit)} ${unit}, ${state}${unknown ? `, ${unknown} ${unknown === 1 ? "meal" : "meals"} unknown` : ""}`}
      >
        {!!activity?.calories && (
          <View
            testID="day-activity"
            style={{
              position: "absolute",
              right: 0,
              height: 12,
              borderRadius: 6,
              backgroundColor: mint,
              opacity: 0.55,
              width: ((activity.calories / goal) * 100 + "%") as `${number}%`,
            }}
          />
        )}
        <View
          style={{
            backgroundColor: color,
            height: 12,
            borderRadius: 6,
            width: (Math.min(100, (value / goal) * 100) + "%") as `${number}%`,
          }}
        />
        <View
          style={{
            position: "absolute",
            height: 20,
            width: 3,
            top: -4,
            borderRadius: 2,
            backgroundColor: "white",
            left: (marker * 100 + "%") as `${number}%`,
            marginLeft: -1.5,
          }}
        />
      </View>
    </View>
  );
}
