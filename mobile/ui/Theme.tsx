import React, { createContext, useContext, useEffect, useState } from "react";
import { StyleSheet, Pressable, Text, View, StatusBar } from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import { native, failure } from "../diary";

const palettes = {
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
    ink: "#f2efff",
    dim: "#c3bbd9",
    amber: "#ffb486",
    mint: "#b5acff",
    paper: "#121120",
    surface: "#211f33",
    soft: "#312d48",
    border: "#443f5e",
    card: ["#34295b", "#241e43"],
    warning: "#ffca9c",
    warnBg: "#4b302a",
  },
} as const;
export type ThemeName = keyof typeof palettes;
type Palette = (typeof palettes)[ThemeName];
const names = Object.keys(palettes) as ThemeName[];
const Theme = createContext<{
  name: ThemeName;
  choose: (v: ThemeName) => void;
} | null>(null);
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [name, setName] = useState<ThemeName>();
  useEffect(() => {
    Storage.getItem("appearance")
      .then((v) => setName(names.find((n) => n === v) ?? "Forest"))
      .catch(() => setName("Forest"));
  }, []);
  useEffect(() => {
    if (!name) return;
    Storage.setItem("appearance", name).catch(() => failure("app", "snapshot"));
    native?.setTheme?.(name).catch(() => failure("widget", "snapshot"));
  }, [name]);
  if (!name) return null;
  return (
    <Theme.Provider value={{ name, choose: setName }}>
      <StatusBar
        barStyle={name === "Midnight" ? "light-content" : "dark-content"}
      />
      {children}
    </Theme.Provider>
  );
}
const styles = {
  Forest: createStyles(palettes.Forest),
  Coast: createStyles(palettes.Coast),
  Midnight: createStyles(palettes.Midnight),
};
export function useTheme() {
  const { name, choose } = useContext(Theme)!;
  const palette = palettes[name];
  const s = styles[name];
  return { name, choose, s, ...palette };
}
export function ThemePicker() {
  const { name, choose, s, ink } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.bold}>Appearance</Text>
      <View style={s.row}>
        {names.map((n) => {
          const p = palettes[n],
            selected = name === n;
          return (
            <Pressable
              key={n}
              accessibilityRole="radio"
              aria-checked={selected}
              accessibilityState={{ checked: selected }}
              accessibilityLabel={n}
              onPress={() => choose(n)}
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
