import React from "react";
import { View, Text } from "react-native";
import { useTheme } from "./Theme";
const round = (x: number) => Math.round(x * 10) / 10;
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
  protein = false,
}: {
  value: number;
  goal: number;
  protein?: boolean;
  marker: number;
}) {
  const { s, amber, mint, stack } = useTheme();
  const color = protein ? mint : amber,
    unit = protein ? "g" : "kcal",
    diff = round(goal - value);
  return (
    <View style={{ gap: 9 }}>
      <View style={s.group}>
        <Text style={[s.bold, { color: "white" }]}>
          {protein ? "Protein" : "Calories"}
        </Text>
        <Text style={[s.small, { color: "#ffffffde" }]}>
          {value} / {goal} {unit}
        </Text>
      </View>
      <View style={s.track}>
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
        {protein ? "At this intake" : "By now"} ·{" "}
        {protein ? round(goal * marker) : Math.round(goal * marker)} {unit}
        {protein && round(goal * marker - value) > 0
          ? " · " + round(goal * marker - value) + " g behind"
          : ""}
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
          style={[s.h, { fontSize: protein ? 27 : stack ? 30 : 43, color }]}
        >
          {Math.abs(diff).toLocaleString("en-US")}
        </Text>
        <Text style={[s.bold, { color }]}>
          {unit} {diff < 0 ? "over" : "left"}
        </Text>
      </View>
    </View>
  );
}
