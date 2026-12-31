import React, { createContext, useContext, useEffect, useState } from "react";
import {
  StyleSheet,
  Pressable,
  Text,
  View,
  StatusBar,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import { native, failure } from "../diary";

import { light, night, type ThemeName } from "./palettes";
type Palette = (typeof light | typeof night)[ThemeName];
const names = Object.keys(light) as ThemeName[];
const Theme = createContext<{
  name: ThemeName;
  dark: boolean;
  choose: (value: ThemeName) => void;
} | null>(null);
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [name, choose] = useState<ThemeName>();
  const dark = useColorScheme() === "dark";
  useEffect(() => {
    Storage.getItem("appearance")
      .then((value) => {
        // Earlier builds stored palette:mode. Keep only the palette.
        const stored = value?.split(":")[0];
        choose(names.find((n) => n === stored) ?? "Coast");
      })
      .catch(() => choose("Coast"));
  }, []);
  useEffect(() => {
    if (!name) return;
    Storage.setItem("appearance", name).catch(() => failure("app", "snapshot"));
    native?.setTheme?.(name).catch(() => failure("widget", "snapshot"));
  }, [name]);
  if (!name) return null;
  return (
    <Theme.Provider value={{ name, choose, dark }}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
      {children}
    </Theme.Provider>
  );
}
export function useTheme() {
  const context = useContext(Theme)!;
  const palette = (context.dark ? night : light)[context.name];
  const { width, fontScale } = useWindowDimensions();
  const stack = width / fontScale < 330;
  const s = React.useMemo(() => createStyles(palette, stack), [palette, stack]);
  return { ...context, stack, s, ...palette };
}
export function ThemePicker() {
  const { name, dark, choose, s, ink } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.bold}>Color palette</Text>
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
              onPress={() => choose(n)}
              style={[s.fill, { gap: 6 }]}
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
function createStyles(
  { paper, ink, dim, green, surface, border, soft, warning, warnBg }: Palette,
  stack: boolean,
) {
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
    small: { fontFamily: "Manrope_500Medium", fontSize: 14, color: dim },
    group: stack
      ? { gap: 12 }
      : {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        },
    fill: stack ? { width: "100%" } : { flex: 1 },
    row: {
      flexWrap: "wrap",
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
    card: { borderRadius: 28, padding: stack ? 14 : 23, gap: 18 },
    track: { borderRadius: 6, height: 12, backgroundColor: "#ffffff25" },
    box: { backgroundColor: surface, padding: 17, borderRadius: 20, gap: 15 },
    line: { borderTopWidth: 1, borderColor: border, paddingTop: 15 },
    btn: {
      maxWidth: "100%",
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
