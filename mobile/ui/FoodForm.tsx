import React, { useContext, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  catalog,
  inline,
  keys,
  shown,
  type Nutrient,
  type Values,
} from "../nutrients";
import {
  scaled,
  servingText,
  stepped,
  unitName,
  units,
  usual,
  type Portion,
  type Unit,
} from "../portion";
import { Button, Field, Locked, Select } from "./Controls";
import { numeric, validAmount, type Amounts } from "./Targets";
import { useTheme } from "./Theme";

// An amount as typed, and the amount that the nutrition fields are for.
export type Measure = { amount: string; unit: Unit; per: string };
export const oneServing: Measure = { amount: "1", unit: "serving", per: "1" };
export type Draft = {
  description: string;
  // Used only without a measure, for text that can't be read as an amount.
  text: string;
  measure: Measure | null;
  calories: string;
  nutrients: Amounts;
};
export const validCalories = (v: string) =>
  /^\d+$/.test(v.trim()) && Number(v) <= 50000;
const positive = (v: string) => validAmount(v) && numeric(v) > 0;

type Result = {
  serving: string;
  calories: number;
  nutrients: Values;
  portion?: Portion;
};
// The food as it would be saved, or what the form still needs.
export function result({
  text,
  measure,
  calories,
  nutrients,
}: Draft): Result | string {
  if (measure && !positive(measure.amount))
    return "Enter an amount above 0, with up to three decimals.";
  if (measure && !positive(measure.per))
    return "Enter the amount that the nutrition is for.";
  if (!calories.trim()) return "Add calories to see the total.";
  const known = Object.entries(nutrients).filter(([, v]) => v.trim());
  if (!validCalories(calories) || !known.every(([, v]) => validAmount(v)))
    return "Check the calories and nutrients.";
  const values = {
    calories: Number(calories),
    nutrients: Object.fromEntries(
      known.map(([k, v]) => [k, numeric(v)]),
    ) as Values,
  };
  if (!measure)
    return text.trim()
      ? { serving: text.trim(), ...values }
      : "Enter the portion.";
  const portion = {
    amount: numeric(measure.amount),
    unit: measure.unit,
    reference: { amount: numeric(measure.per), ...values },
  };
  const total = scaled(portion);
  if (
    total.calories > 50000 ||
    Object.values(total.nutrients).some((v) => v > 1000000)
  )
    return "That is more than one entry can hold.";
  return { serving: servingText(portion), ...total, portion };
}

const UnitPicker = ({
  unit,
  change,
}: {
  unit: Unit;
  change: (unit: Unit) => void;
}) => (
  <Select
    label="Unit"
    value={unit}
    options={units.map((u) => ({ id: u, name: u }))}
    change={change}
  />
);

function Stepper({
  measure,
  change,
}: {
  measure: Measure;
  change: (amount: string) => void;
}) {
  const { s, ink, dim, stack } = useTheme();
  const locked = useContext(Locked);
  const { amount, unit } = measure;
  const named = unitName(unit, positive(amount) ? numeric(amount) : 1);
  const step = (direction: 1 | -1, sign: string, label: string) => {
    const next =
      !locked && positive(amount)
        ? stepped(numeric(amount), unit, direction)
        : null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: next === null }}
        disabled={next === null}
        onPress={() => {
          change(String(next));
          AccessibilityInfo.announceForAccessibility(
            servingText({ amount: next!, unit }),
          );
        }}
        style={({ pressed }) => [
          s.circle,
          { width: 54, height: 54, borderRadius: 18 },
          pressed && { opacity: 0.6 },
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.5}
          style={[s.section, { color: next === null ? dim : ink }]}
        >
          {sign}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 7 }}>
      <Text style={s.small}>{stack ? "Amount · " + named : "Amount"}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {step(-1, "−", "Decrease amount")}
        <TextInput
          style={[s.input, { flex: 1, minWidth: 0, textAlign: "center" }]}
          testID="Amount"
          accessibilityLabel={"Amount in " + unitName(unit, 2)}
          value={amount}
          editable={!locked}
          onChangeText={locked ? undefined : change}
          selectTextOnFocus
          keyboardType="decimal-pad"
          maxFontSizeMultiplier={2}
        />
        {step(1, "+", "Increase amount")}
        {!stack && <Text style={s.bold}>{named}</Text>}
      </View>
    </View>
  );
}

// Turns a text portion, such as "1 bowl", into an amount. Only the person knows it.
function Measuring({
  text,
  done,
}: {
  text: string;
  done: (measure: Measure) => void;
}) {
  const { s } = useTheme();
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState("");
  const [unit, setUnit] = useState<Unit>("g");
  if (!open)
    return <Button muted text="Set an amount" press={() => setOpen(true)} />;
  return (
    <View style={s.box}>
      <Text style={s.bold}>How much is “{text.trim()}”?</Text>
      <Field label="Portion amount" numeric value={size} set={setSize} />
      <UnitPicker unit={unit} change={setUnit} />
      <Text style={s.small}>
        The nutrition stays as it is for this amount. Then you can have more or
        less.
      </Text>
      <Button
        text="Use this amount"
        disabled={!positive(size)}
        press={() => done({ amount: size, unit, per: size })}
      />
    </View>
  );
}

export function FoodForm({
  draft,
  change,
  tracked,
  estimated,
  fresh,
  slot,
}: {
  draft: Draft;
  change: (changes: Partial<Draft>) => void;
  tracked: Nutrient[];
  estimated: boolean;
  // A food that isn't known yet. The unit of a known one stays.
  fresh: boolean;
  slot?: React.ReactNode;
}) {
  const { s } = useTheme();
  const [editing, setEditing] = useState(fresh);
  const [all, setAll] = useState(false);
  const { measure, nutrients } = draft;
  const total = result(draft);
  const food = typeof total === "string" ? null : total;
  const listed = keys.filter(
    (k) => all || tracked.includes(k) || nutrients[k] !== undefined,
  );
  function changeUnit(unit: Unit) {
    const { amount, per, unit: before } = measure!;
    if (unit === before) return;
    const known = [draft.calories, ...Object.values(nutrients)].some((v) =>
      v.trim(),
    );
    const next = String(usual(unit));
    // Nutrition for an egg says nothing about a cup, so ask for it again. From pieces to
    // weight, start both amounts again too, but keep an amount that was typed before any
    // unit was chosen.
    if (known) {
      setEditing(true);
      AccessibilityInfo.announceForAccessibility(
        "Nutrition cleared. Enter it for the new unit.",
      );
    }
    change({
      calories: "",
      nutrients: {},
      measure:
        usual(before) === usual(unit)
          ? { unit, amount, per }
          : {
              unit,
              amount:
                before === oneServing.unit && !known && amount !== per
                  ? amount
                  : next,
              per: next,
            },
    });
  }
  const fields = [
    <Field
      key="calories"
      label="Calories · kcal"
      numeric
      value={draft.calories}
      set={(calories) => change({ calories })}
    />,
    ...listed.map((k) => (
      <Field
        key={k}
        label={catalog[k].join(" · ")}
        numeric
        value={nutrients[k] ?? ""}
        set={(v) => change({ nutrients: { ...nutrients, [k]: v } })}
      />
    )),
  ];
  const amount = (k: Nutrient, values: Values) =>
    values[k] === undefined
      ? catalog[k][0] + " unknown"
      : `${shown(values[k], catalog[k][1])} ${catalog[k][1]} ${inline(catalog[k][0])}`;
  const rest =
    food &&
    keys.filter(
      (k) =>
        k !== "protein" &&
        (tracked.includes(k) || food.nutrients[k] !== undefined),
    );
  return (
    <>
      <Field
        label="Food"
        value={draft.description}
        set={(description) => change({ description })}
      />
      {slot}
      {measure ? (
        <>
          {fresh && <UnitPicker unit={measure.unit} change={changeUnit} />}
          <Stepper
            measure={measure}
            change={(amount) => change({ measure: { ...measure, amount } })}
          />
        </>
      ) : (
        <>
          <Field
            label="Portion"
            value={draft.text}
            set={(text) => change({ text })}
          />
          <Measuring
            text={draft.text}
            done={(measure) => change({ measure })}
          />
        </>
      )}
      <View style={[s.box, { gap: 6 }]} testID="nutrition-total">
        {food ? (
          <>
            <Text style={s.small}>Nutrition for {food.serving}</Text>
            <Text style={s.section}>
              {estimated ? "≈ " : ""}
              {shown(food.calories, "kcal")} kcal
            </Text>
            <Text style={s.bold}>{amount("protein", food.nutrients)}</Text>
            {!!rest?.length && (
              <Text style={s.small}>
                {rest.map((k) => amount(k, food.nutrients)).join(" · ")}
              </Text>
            )}
          </>
        ) : (
          <Text style={s.body}>{total as string}</Text>
        )}
      </View>
      <Button
        muted
        text={editing ? "Hide nutrition fields" : "Edit nutrition"}
        expanded={editing}
        press={() => setEditing(!editing)}
      />
      {editing && (
        <>
          {measure && (
            <Field
              label={"These values are for · " + unitName(measure.unit, 2)}
              numeric
              value={measure.per}
              set={(per) => change({ measure: { ...measure, per } })}
            />
          )}
          {Array.from({ length: Math.ceil(fields.length / 2) }, (_, i) => (
            <View style={s.group} key={i}>
              {fields.slice(i * 2, i * 2 + 2)}
            </View>
          ))}
          <Text style={s.small}>
            Leave unknown nutrients blank. Enter 0 only if known.
          </Text>
          {listed.length < keys.length && (
            <Button muted text="More nutrients" press={() => setAll(true)} />
          )}
        </>
      )}
    </>
  );
}
