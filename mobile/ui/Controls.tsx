import React from "react";
import { View, Text, Pressable, TextInput, Switch } from "react-native";
import { useTheme } from "./Theme";
export function Button({
  text,
  press,
  muted = false,
  disabled = false,
}: {
  text: string;
  press: () => void;
  muted?: boolean;
  disabled?: boolean;
}) {
  const { s, ink, soft } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        s.btn,
        muted && { backgroundColor: soft },
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      <Text style={[s.bold, { color: muted ? ink : "white" }]}>{text}</Text>
    </Pressable>
  );
}
export function Field({
  label,
  value,
  set,
  numeric,
  secure,
}: {
  label: string;
  value: string;
  set: (x: string) => void;
  numeric?: boolean;
  secure?: boolean;
}) {
  const { s, name } = useTheme();
  return (
    <View style={{ gap: 7, flex: 1 }}>
      <Text style={s.small}>{label}</Text>
      <TextInput
        style={s.input}
        testID={label}
        accessibilityLabel={label}
        value={value}
        onChangeText={set}
        keyboardAppearance={name === "Midnight" ? "dark" : "light"}
        keyboardType={numeric ? "decimal-pad" : "default"}
        secureTextEntry={secure}
        autoCapitalize={secure ? "none" : "sentences"}
        autoCorrect={!secure}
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
  return (
    <View style={s.row}>
      <Text style={[s.bold, { flex: 1 }]}>{text}</Text>
      <Switch
        value={value}
        onValueChange={change}
        trackColor={{ true: green }}
      />
    </View>
  );
}
