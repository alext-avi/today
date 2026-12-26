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
  const { s, ink, soft, dim } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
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
  numeric,
  secure,
}: {
  label: string;
  value: string;
  set: (x: string) => void;
  numeric?: boolean;
  secure?: boolean;
}) {
  const { s } = useTheme();
  return (
    <View style={[s.fill, { gap: 7 }]}>
      <Text style={s.small}>{label}</Text>
      <TextInput
        style={s.input}
        testID={label}
        accessibilityLabel={label}
        value={value}
        onChangeText={set}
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
        accessibilityLabel={text}
        value={value}
        onValueChange={change}
        trackColor={{ true: green }}
      />
    </View>
  );
}
