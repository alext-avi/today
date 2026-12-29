import React from "react";
import { View, Text } from "react-native";
import type { Activity } from "../activity";
import { activityText } from "./ActivityChoice";
import { useTheme } from "./Theme";
import {
  round,
  catalog,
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
    state = status(direction, value, goal, pace, unknown),
    diff = round(goal - value);
  return (
    <View style={{ gap: 9 }}>
      <View style={s.group}>
        <Text style={[s.bold, { color: "white" }]}>
          {nutrient ? catalog[nutrient][0] : "Calories"} · {direction}
        </Text>
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {value}
          {unknown ? "+" : ""} / {goal} {unit}
        </Text>
      </View>
      {activity && (
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {activityText(activity)
            .split("+")
            .map((part, i) => (
              <Text key={i} style={!!i && { color: mint }}>
                {(i ? "+" : "") + part}
              </Text>
            ))}
        </Text>
      )}
      <View style={s.track}>
        {!!activity?.calories && (
          <View
            style={{
              position: "absolute",
              right: 0,
              height: 9,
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
            height: 9,
            borderRadius: 6,
            width: (Math.min(100, (value / goal) * 100) + "%") as `${number}%`,
          }}
        />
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
        {nutrient ? "At this intake" : "By now"} · {pace} {unit} ·{" "}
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
            ? value.toLocaleString("en-US") + (unknown ? "+" : "")
            : Math.abs(diff).toLocaleString("en-US")}
        </Text>
        <Text style={[s.bold, { color }]}>
          {unit}{" "}
          {unknown
            ? "known"
            : state === "met"
              ? "logged"
              : diff < 0
                ? "over"
                : "left"}
        </Text>
      </View>
    </View>
  );
}
