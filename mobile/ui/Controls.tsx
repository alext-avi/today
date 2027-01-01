import React, { createContext, useContext, useState } from "react";
import { Alert, View, Text, Pressable, TextInput, Switch } from "react-native";
import { SymbolView } from "expo-symbols";
import { preview } from "../diary";
import { useTheme } from "./Theme";
export type Icon = React.ComponentProps<typeof SymbolView>["name"];
const drawn: Record<string, string> = {
  "chevron.left": "‹",
  "chevron.right": "›",
  "chevron.up": "⌃",
  "chevron.down": "⌄",
  xmark: "×",
  "sun.max.fill": "☀",
};
export const icon = (name: Icon, color: string, size = 20) =>
  preview ? (
    <Text style={{ color, fontSize: size }}>{drawn[String(name)] ?? "⚙"}</Text>
  ) : (
    <SymbolView name={name} tintColor={color} size={size} />
  );
export function confirm(
  title: string,
  body: string,
  act: string,
  then: () => void,
) {
  if (preview) {
    if (window.confirm(title)) then();
  } else
    Alert.alert(title, body, [
      { text: "Cancel" },
      { text: act, style: "destructive", onPress: then },
    ]);
}
// Set around a form while it is being saved. A change then would be lost when it closes.
export const Locked = createContext(false);
export function Button({
  text,
  press,
  muted = false,
  disabled: off = false,
  checked,
  expanded,
  largest,
}: {
  text: string;
  press: () => void;
  muted?: boolean;
  disabled?: boolean;
  // Set for one of a group of choices.
  checked?: boolean;
  // Set for a button that opens and closes what is below it.
  expanded?: boolean;
  // Limits text scaling where a button can't scroll out of the way.
  largest?: number;
}) {
  const { s, ink, soft, dim } = useTheme();
  const disabled = useContext(Locked) || off;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "radio"}
      accessibilityState={{ disabled, checked, expanded }}
      aria-checked={checked}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        s.btn,
        (muted || disabled) && { backgroundColor: soft },
        pressed && { transform: [{ scale: 0.98 }] },
      ]}
    >
      <Text
        maxFontSizeMultiplier={largest}
        style={[
          s.bold,
          {
            textAlign: "center",
            color: disabled ? dim : muted ? ink : "white",
          },
        ]}
      >
        {text}
      </Text>
    </Pressable>
  );
}
export function Field({
  label,
  value,
  set,
  done,
  numeric,
  secure,
  capitals,
}: {
  label: string;
  value: string;
  set: (x: string) => void;
  done?: () => void;
  numeric?: boolean;
  secure?: boolean;
  // For names and codes: fixed capitals and no autocorrect.
  capitals?: "words" | "characters";
}) {
  const { s } = useTheme();
  const locked = useContext(Locked);
  return (
    <View style={[s.fill, { gap: 7 }]}>
      <Text style={s.small}>{label}</Text>
      <TextInput
        style={s.input}
        testID={label}
        accessibilityLabel={label}
        value={value}
        editable={!locked}
        onChangeText={locked ? undefined : set}
        onBlur={done}
        keyboardType={numeric ? "decimal-pad" : "default"}
        secureTextEntry={secure}
        autoCapitalize={capitals ?? (secure ? "none" : "sentences")}
        autoCorrect={!secure && !capitals}
      />
    </View>
  );
}
export function Toggle({
  text,
  value,
  change,
}: {
  text: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  const { s, green } = useTheme();
  const locked = useContext(Locked);
  return (
    <View style={s.row}>
      <Text style={[s.bold, { flex: 1 }]}>{text}</Text>
      <Switch
        accessibilityLabel={text}
        disabled={locked}
        value={value}
        onValueChange={change}
        trackColor={{ true: green }}
      />
    </View>
  );
}
// One line that shows the choice, and opens the others below it.
export function Select<T extends string | null>({
  label,
  value,
  options,
  change,
  locked: fixed = false,
}: {
  label: string;
  value: T;
  options: { id: T; name: string }[];
  change: (id: T) => void;
  locked?: boolean;
}) {
  const { s, green, soft, ink, dim } = useTheme();
  const locked = useContext(Locked) || fixed;
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.id === value)?.name ?? "";
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        testID={label}
        accessibilityRole="button"
        accessibilityLabel={label + ", " + chosen}
        accessibilityState={{ expanded: open, disabled: locked }}
        aria-expanded={open}
        disabled={locked}
        onPress={() => setOpen(!open)}
        style={[s.input, s.row]}
      >
        <Text style={s.small}>{label}</Text>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            flexShrink: 1,
            gap: 8,
          }}
        >
          <Text style={[s.bold, { flexShrink: 1, color: locked ? dim : ink }]}>
            {chosen}
          </Text>
          {icon(open ? "chevron.up" : "chevron.down", dim, 14)}
        </View>
      </Pressable>
      {open && !locked && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {options.map(({ id, name }) => {
            const selected = id === value;
            return (
              <Pressable
                key={id ?? "none"}
                accessibilityLabel={name}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                onPress={() => {
                  change(id);
                  setOpen(false);
                }}
                style={{
                  minHeight: 44,
                  maxWidth: "100%",
                  borderRadius: 16,
                  justifyContent: "center",
                  paddingHorizontal: 13,
                  paddingVertical: 8,
                  backgroundColor: selected ? green : soft,
                }}
              >
                <Text style={[s.bold, { color: selected ? "white" : ink }]}>
                  {selected ? "✓ " : ""}
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}
