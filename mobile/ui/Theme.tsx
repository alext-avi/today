import React, { createContext, useContext, useEffect, useState } from "react";
import {
  StyleSheet,
  Pressable,
  Text,
  View,
  StatusBar,
  useColorScheme,
} from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import { native, failure } from "../diary";

const light = {
  Forest: {
    green: "#143f35",
    ink: "#183e35",
    dim: "#52685f",
    amber: "#ffbd65",
    mint: "#8be6bd",
    paper: "#f6f6ef",
    surface: "#ffffff",
    soft: "#e6ede6",
    border: "#dce4de",
    card: ["#174c3f", "#10372f"],
    warning: "#8e431c",
    warnBg: "#fff0dd",
  },
  Coast: {
    green: "#13567a",
    ink: "#14354e",
    dim: "#4b6476",
    amber: "#ffd081",
    mint: "#79e5ff",
    paper: "#eef6fb",
    surface: "#ffffff",
    soft: "#dcecf7",
    border: "#c5dae8",
    card: ["#125779", "#0a3359"],
    warning: "#884217",
    warnBg: "#fff0dd",
  },
  Midnight: {
    green: "#6750b7",
    ink: "#302650",
    dim: "#605574",
    amber: "#ffb486",
    mint: "#b5acff",
    paper: "#f6f3ff",
    surface: "#ffffff",
    soft: "#ede8fc",
    border: "#d7cfee",
    card: ["#34295b", "#241e43"],
    warning: "#884217",
    warnBg: "#fff0dd",
  },
} as const;
export type ThemeName = keyof typeof light;
const black = { paper: "#000000", warning: "#ffca9c", warnBg: "#42261b" };
const night = {
  Forest: {
    ...light.Forest,
    ...black,
    green: "#17634f",
    ink: "#e4faf1",
    dim: "#a6c6b9",
    surface: "#0d1915",
    soft: "#1b3129",
    border: "#365449",
    card: ["#11382d", "#071712"],
  },
  Coast: {
    ...light.Coast,
    ...black,
    green: "#095fab",
    ink: "#eaf5ff",
    dim: "#abc2d8",
    mint: "#59bdff",
    surface: "#0c141e",
    soft: "#142a40",
    border: "#354e66",
    card: ["#0c3157", "#05111e"],
  },
  Midnight: {
    ...light.Midnight,
    ...black,
    ink: "#f2efff",
    dim: "#c3bbd9",
    surface: "#171425",
    soft: "#302a45",
    border: "#494263",
    card: ["#302654", "#100d20"],
  },
} as const;
type Palette = (typeof light | typeof night)[ThemeName];
const names = Object.keys(light) as ThemeName[];
const modes = ["System", "Light", "Night"] as const;
type Mode = (typeof modes)[number];
type Preference = { name: ThemeName; mode: Mode };
function parse(value: string | null): Preference {
  const [stored, mode] = (value ?? "").split(":");
  const name = names.find((n) => n === stored) ?? "Coast";
  return {
    name,
    mode:
      modes.find((m) => m === mode) ??
      (stored === "Midnight" ? "Night" : "System"),
  };
}
const Theme = createContext<
  (Preference & { dark: boolean; choose: (v: Preference) => void }) | null
>(null);
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, choose] = useState<Preference>();
  const system = useColorScheme();
  useEffect(() => {
    Storage.getItem("appearance")
      .then((v) => choose(parse(v)))
      .catch(() => choose(parse(null)));
  }, []);
  useEffect(() => {
    if (!preference) return;
    const value = preference.name + ":" + preference.mode;
    Storage.setItem("appearance", value).catch(() =>
      failure("app", "snapshot"),
    );
    native?.setTheme?.(value).catch(() => failure("widget", "snapshot"));
  }, [preference]);
  if (!preference) return null;
  const dark =
    preference.mode === "Night" ||
    (preference.mode === "System" && system === "dark");
  return (
    <Theme.Provider value={{ ...preference, choose, dark }}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
      {children}
    </Theme.Provider>
  );
}
export function useTheme() {
  const context = useContext(Theme)!;
  const palette = (context.dark ? night : light)[context.name];
  const s = React.useMemo(() => createStyles(palette), [palette]);
  return { ...context, s, ...palette };
}
export function ThemePicker() {
  const { name, mode, dark, choose, s, ink, soft, green } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.bold}>Appearance</Text>
      <View
        style={{
          flexDirection: "row",
          backgroundColor: soft,
          borderRadius: 15,
          padding: 4,
        }}
      >
        {modes.map((m) => (
          <Pressable
            key={m}
            accessibilityRole="radio"
            accessibilityLabel={m}
            aria-checked={mode === m}
            accessibilityState={{ checked: mode === m }}
            onPress={() => choose({ name, mode: m })}
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              minHeight: 44,
              borderRadius: 12,
              backgroundColor: m === mode ? green : "transparent",
            }}
          >
            <Text style={[s.bold, { color: m === mode ? "white" : ink }]}>
              {m}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={s.row}>
        {names.map((n) => {
          const p = (dark ? night : light)[n],
            selected = name === n;
          return (
            <Pressable
              key={n}
              accessibilityRole="radio"
              aria-checked={selected}
              accessibilityState={{ checked: selected }}
              accessibilityLabel={n}
              onPress={() => choose({ name: n, mode })}
              style={{ flex: 1, gap: 6 }}
            >
              <View
                style={{
                  padding: 3,
                  borderRadius: 17,
                  borderWidth: 2,
                  borderColor: selected ? ink : "transparent",
                }}
              >
                <View
                  style={{
                    backgroundColor: p.card[0],
                    borderRadius: 12,
                    padding: 11,
                    gap: 7,
                  }}
                >
                  <View
                    style={{
                      height: 5,
                      width: "78%",
                      borderRadius: 5,
                      backgroundColor: p.amber,
                    }}
                  />
                  <View
                    style={{
                      height: 5,
                      width: "52%",
                      borderRadius: 5,
                      backgroundColor: p.mint,
                    }}
                  />
                </View>
              </View>
              <Text style={[s.small, { textAlign: "center", color: ink }]}>
                {selected ? "✓ " : ""}
                {n}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
function createStyles({
  paper,
  ink,
  dim,
  green,
  surface,
  border,
  soft,
  warning,
  warnBg,
}: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: paper },
    page: { padding: 20, gap: 18, paddingBottom: 40 },
    h: {
      fontFamily: "Manrope_800ExtraBold",
      fontSize: 38,
      letterSpacing: -1.5,
      color: ink,
    },
    section: {
      fontFamily: "Manrope_800ExtraBold",
      color: ink,
      fontSize: 23,
      letterSpacing: -0.7,
    },
    bold: { fontFamily: "Manrope_700Bold", fontSize: 16, color: ink },
    body: {
      fontFamily: "Manrope_500Medium",
      fontSize: 16,
      color: ink,
      lineHeight: 24,
    },
    small: { fontFamily: "Manrope_500Medium", fontSize: 13, color: dim },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    circle: {
      width: 46,
      height: 46,
      borderRadius: 23,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: soft,
    },
    card: { borderRadius: 28, padding: 23, gap: 18 },
    track: { borderRadius: 6, height: 9, backgroundColor: "#ffffff25" },
    box: { backgroundColor: surface, padding: 17, borderRadius: 20, gap: 15 },
    line: { borderTopWidth: 1, borderColor: border, paddingTop: 15 },
    btn: {
      backgroundColor: green,
      padding: 16,
      borderRadius: 18,
      alignItems: "center",
    },
    input: {
      backgroundColor: surface,
      borderRadius: 14,
      fontSize: 17,
      padding: 16,
      color: ink,
      borderWidth: 1,
      borderColor: border,
    },
    warn: {
      color: warning,
      backgroundColor: warnBg,
      padding: 12,
      borderRadius: 14,
    },
  });
}
