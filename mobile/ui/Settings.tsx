import React from "react";
import { Pressable, Text, View } from "react-native";
import { icon, type Icon } from "./Controls";
import { androidDemo } from "../diary";
import { useTheme } from "./Theme";

// Every page in Settings and the page it opens from. The menu lists the ones with
// a symbol. To move a setting, move its lines in App.tsx to another page and update
// both `about` texts.
export const pages = {
  settings: { title: "Settings", from: null },
  goals: {
    title: "Goals",
    from: "settings",
    symbol: "target",
    about: "Calories, nutrients, waking hours, meal slots",
  },
  activity: {
    title: "Activity and Health",
    from: "settings",
    symbol: "heart.fill",
    about: "Count activity, Apple Health",
  },
  siri: {
    title: androidDemo ? "Appearance" : "Siri and widgets",
    from: "settings",
    symbol: "mic.fill",
    about: androidDemo ? "Color palette" : "Siri estimates, color palette",
  },
  connections: {
    title: "Connections",
    from: "settings",
    symbol: "link",
    about: "Claude, ChatGPT, other tools",
  },
  account: {
    title: "Account",
    from: "settings",
    symbol: "person.fill",
    about: "Name, sign out, delete account",
  },
  slots: { title: "Meal slots", from: "goals" },
  diagnostics: { title: "Diagnostics", from: "settings" },
} satisfies Record<
  string,
  {
    title: string;
    from: "settings" | "goals" | null;
    symbol?: Icon;
    about?: string;
  }
>;
export type Page = keyof typeof pages;

export function SettingsMenu({
  hidden,
  disabled,
  open,
}: {
  hidden: Page[];
  disabled: Page[];
  open: (page: Page) => void;
}) {
  const { s, ink, dim, soft } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {(Object.keys(pages) as Page[]).map((page) => {
        const row = pages[page];
        if (!("symbol" in row) || hidden.includes(page)) return null;
        return (
          <Pressable
            key={page}
            accessibilityRole="button"
            accessibilityLabel={row.title}
            accessibilityHint={row.about}
            accessibilityState={{ disabled: disabled.includes(page) }}
            disabled={disabled.includes(page)}
            onPress={() => open(page)}
            style={[
              s.box,
              { flexDirection: "row", alignItems: "center", gap: 14 },
              disabled.includes(page) && { opacity: 0.5 },
            ]}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: soft,
              }}
            >
              {icon(row.symbol, ink)}
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={s.bold}>{row.title}</Text>
              <Text style={s.small}>{row.about}</Text>
            </View>
            {icon("chevron.right", dim, 13)}
          </Pressable>
        );
      })}
    </View>
  );
}
