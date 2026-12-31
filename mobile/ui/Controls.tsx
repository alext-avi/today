import React from "react";
import { Alert, View, Text, Pressable, TextInput, Switch } from "react-native";
import { SymbolView } from "expo-symbols";
import { preview } from "../diary";
import { useTheme } from "./Theme";
export type Icon = React.ComponentProps<typeof SymbolView>["name"];
const drawn: Record<string, string> = {
  "chevron.left": "‹",
  "chevron.right": "›",
  "chevron.down": "⌄",
  "chevron.up": "⌃",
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
export function Button({
  text,
  press,
  muted = false,
  disabled = false,
  checked,
  expanded,
}: {
  text: string;
  press: () => void;
  muted?: boolean;
  disabled?: boolean;
  // Set for one of a group of choices.
  checked?: boolean;
  // Set for a button that opens and closes what is below it.
  expanded?: boolean;
}) {
  const { s, ink, soft, dim } = useTheme();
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
  note,
  wrong,
}: {
  label: string;
  value: string;
  set: (x: string) => void;
  done?: () => void;
  numeric?: boolean;
  secure?: boolean;
  // For names and codes: fixed capitals and no autocorrect.
  capitals?: "words" | "characters";
  // Help below the box, or what is wrong with what it holds.
  note?: string;
  wrong?: boolean;
}) {
  const { s, warning } = useTheme();
  return (
    <View style={[s.fill, { gap: 7 }]}>
      <Text style={s.small}>{label}</Text>
      <TextInput
        style={[
          s.input,
          capitals === "characters" && {
            fontFamily: "Menlo",
            letterSpacing: 1,
          },
          wrong && { borderColor: warning },
        ]}
        testID={label}
        accessibilityLabel={label}
        accessibilityHint={note}
        value={value}
        onChangeText={set}
        onBlur={done}
        keyboardType={numeric ? "decimal-pad" : "default"}
        secureTextEntry={secure}
        autoCapitalize={capitals ?? (secure ? "none" : "sentences")}
        autoCorrect={!secure && !capitals}
      />
      {!!note && (
        <Text
          accessibilityRole={wrong ? "alert" : undefined}
          style={[s.small, wrong && { color: warning }]}
        >
          {note}
        </Text>
      )}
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
  return (
    <View style={s.row}>
      <Text style={[s.bold, { flex: 1 }]}>{text}</Text>
      <Switch
        accessibilityLabel={text}
        value={value}
        onValueChange={change}
        trackColor={{ true: green }}
      />
    </View>
  );
}
