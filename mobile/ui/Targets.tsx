import React, { useState } from "react";
import { Text, View, Pressable } from "react-native";
import {
  catalog,
  keys,
  shown,
  type Direction,
  type Nutrient,
  type Values,
} from "../nutrients";
import { androidDemo } from "../diary";
import { Button, Field, Toggle } from "./Controls";
import { useTheme } from "./Theme";

export type Draft = {
  key: Nutrient;
  amount: string;
  direction: Direction;
  pinned: boolean;
};
export type Amounts = Partial<Record<Nutrient, string>>;
export const numeric = (s: string) => Number(s.trim().replace(",", "."));
export const validAmount = (s: string) =>
  /^\d+(?:[.,]\d{1,3})?$/.test(s.trim()) && numeric(s) <= 1000000;
export function describe(food: { nutrients?: Values; protein?: number }) {
  const map = food.nutrients ?? { protein: food.protein };
  return (
    keys
      .filter((k) => map[k] != null)
      .map(
        (k) =>
          shown(map[k]!, catalog[k][1]) +
          " " +
          catalog[k][1] +
          " " +
          catalog[k][0].toLowerCase(),
      )
      .join(" · ") || "Nutrients unknown"
  );
}
function DirectionPicker({
  name,
  value,
  set,
}: {
  name: string;
  value: Direction;
  set: (v: Direction) => void;
}) {
  const { s, soft, ink, green } = useTheme();
  return (
    <View style={s.row}>
      {(["min", "max"] as const).map((d) => {
        const title = d === "min" ? "Minimum" : "Maximum";
        return (
          <Pressable
            key={d}
            accessibilityLabel={name + " " + title.toLowerCase()}
            accessibilityRole="radio"
            accessibilityState={{ checked: d === value }}
            onPress={() => set(d)}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 12,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: d === value ? green : soft,
            }}
          >
            <Text style={[s.bold, { color: d === value ? "white" : ink }]}>
              {d === value ? "✓ " : ""}
              {title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
export function TargetEditor({
  mode,
  setMode,
  list,
  setList,
}: {
  mode: Direction;
  setMode: (d: Direction) => void;
  list: Draft[];
  setList: (d: Draft[]) => void;
}) {
  const { s } = useTheme();
  const [adding, setAdding] = useState(false);
  const waiting = list.filter((t) => t.pinned && t.amount.trim()).slice(2);
  const available = keys.filter((k) => !list.some((t) => t.key === k));
  return (
    <>
      <DirectionPicker name="Calories" value={mode} set={setMode} />
      {list.map((t) => {
        const [name, unit] = catalog[t.key];
        const patch = (changes: Partial<Draft>) =>
          setList(list.map((v) => (v === t ? { ...t, ...changes } : v)));
        return (
          <View key={t.key} style={s.box}>
            <View style={s.group}>
              <Field
                label={name + " · " + unit}
                numeric
                value={t.amount}
                set={(amount) => patch({ amount })}
              />
              <Button
                muted
                text={"Remove " + name.toLowerCase()}
                press={() => setList(list.filter((v) => v !== t))}
              />
            </View>
            <DirectionPicker
              name={name}
              value={t.direction}
              set={(direction) => patch({ direction })}
            />
            {!androidDemo && (
              <Toggle
                text={"Pin " + name.toLowerCase() + " to widget"}
                value={t.pinned}
                change={(pinned) => patch({ pinned })}
              />
            )}
          </View>
        );
      })}
      {available.length > 0 && (
        <Button
          muted
          text={adding ? "Close nutrient list" : "Add nutrient"}
          press={() => setAdding(!adding)}
        />
      )}
      {adding &&
        available.map((key) => (
          <Button
            key={key}
            muted
            text={catalog[key][0]}
            press={() => {
              setList([
                ...list,
                {
                  key,
                  direction: [
                    "sodium",
                    "saturatedFat",
                    "sugar",
                    "addedSugar",
                  ].includes(key)
                    ? "max"
                    : "min",
                  amount: "",
                  pinned: true,
                },
              ]);
              setAdding(false);
            }}
          />
        ))}
      <Text style={s.small}>
        Blank amounts remove optional goals.
        {!androidDemo && (
          <>
            {" "}
            Beside calories, the small widget shows the first pinned nutrient
            and the medium up to two, fewer with larger text.
            {waiting.length > 0 &&
              " Without a bar there: " +
                waiting.map((t) => catalog[t.key][0]).join(", ") +
                "."}{" "}
            To choose for each widget, add nackly goals to your Home Screen,
            then touch and hold it and choose Edit Widget.
          </>
        )}
      </Text>
    </>
  );
}
