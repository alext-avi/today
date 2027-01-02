import React, { useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import type { Entry, Today } from "../diary";
import { shown, shownTotal } from "../nutrients";
import { icon } from "./Controls";
import { describe } from "./Targets";
import { useTheme } from "./Theme";

// A meal shows the clock time where it was logged. Answers from an older server are in UTC.
export const diaryTime = (iso: string, zone: string) => {
  const utc = iso.endsWith("Z");
  return new Date(utc ? iso : iso.slice(0, 19) + "Z").toLocaleTimeString(
    "en-US",
    { hour: "numeric", minute: "2-digit", timeZone: utc ? zone : "UTC" },
  );
};

type Section = { id: string | null; name: string; entries: Entry[] };
type Edit = (entry: Entry) => void;

function sections(d: Today) {
  const { slots, entries } = d;
  // The server supplies slots in configured time order, including ties.
  const groups = new Map<string | null, Section>();
  for (const { id, name } of slots ?? [])
    groups.set(id, { id, name, entries: [] });
  const other: Section = { id: null, name: "Unassigned", entries: [] };
  groups.set(null, other);
  for (const entry of entries)
    (groups.get(entry.slotId ?? null) ?? other).entries.push(entry);
  const occupied = [...groups.values()].filter((group) => group.entries.length);
  for (const group of occupied)
    group.entries.sort((a, b) => Date.parse(a.eaten) - Date.parse(b.eaten));
  return occupied;
}

function subtotal(entries: Entry[]) {
  let calories = 0,
    protein = 0,
    unknown = 0;
  for (const meal of entries) {
    calories += meal.calories;
    // Older answers have no map. In a map, a missing key is unknown.
    const grams = (meal.nutrients ?? meal).protein;
    if (grams == null) unknown++;
    else protein += grams;
  }
  const estimated = entries.some((entry) => entry.estimated);
  const kcal = shown(calories, "kcal") + " kcal";
  const known = shownTotal(protein, "g", unknown);
  let grams = known + " g",
    spoken = grams + " protein";
  if (unknown === entries.length) {
    grams = "Protein unknown";
    spoken = "protein unknown";
  } else if (unknown) {
    // As on the dashboard, "logged" says that some amounts are unknown.
    grams += " logged";
    spoken = "at least " + spoken;
  }
  return {
    text: (estimated ? "≈ " : "") + kcal + " · " + grams,
    label: (estimated ? "about " : "") + kcal + ", " + spoken,
  };
}

// Any larger, and "Unassigned" breaks on the narrowest phone.
const large = { maxFontSizeMultiplier: 2.3 };

// Lines break between nutrients, or inside one if the text is too large for it.
const nutrients = (meal: Entry, room: number) =>
  room < 260
    ? describe(meal)
    : describe(meal)
        .split(" · ")
        .map((part) => part.replaceAll(" ", "\u00a0"))
        .join("\u00a0· ");

function MealCard({
  group,
  zone,
  expanded,
  toggle,
  edit,
}: {
  group: Section;
  zone: string;
  expanded: boolean;
  toggle: () => void;
  edit: Edit;
}) {
  const { s, stack, dim } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { name, entries } = group;
  const count = entries.length + (entries.length === 1 ? " item" : " items");
  const total = subtotal(entries);
  return (
    <View style={[s.box, { gap: 0, paddingVertical: 0 }]}>
      <Pressable
        accessibilityRole="button"
        testID={
          group.id === null ? "diary-unassigned" : "diary-slot-" + group.id
        }
        aria-expanded={expanded}
        accessibilityLabel={name + ", " + count + ", " + total.label}
        onPress={toggle}
        style={{
          minHeight: 48,
          paddingVertical: 14,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        <View
          style={{
            flex: 1,
            flexDirection: stack ? "column" : "row",
            gap: 6,
            alignItems: stack ? "stretch" : "center",
          }}
        >
          <View style={[s.fill, { gap: 3 }]}>
            <Text {...large} accessibilityRole="header" style={s.bold}>
              {name}
            </Text>
            <Text {...large} style={s.small}>
              {count}
            </Text>
          </View>
          <Text
            {...large}
            style={[
              s.bold,
              {
                fontSize: 14,
                flexShrink: 1,
                maxWidth: stack ? "100%" : "54%",
                textAlign: stack ? "left" : "right",
              },
            ]}
          >
            {total.text}
          </Text>
        </View>
        {icon(expanded ? "chevron.up" : "chevron.down", dim, 15)}
      </Pressable>
      {expanded &&
        entries.map((m) => (
          <Pressable
            key={m.id}
            accessibilityRole="button"
            // Without the name of the chevron.
            accessibilityLabel={[
              m.description,
              (m.estimated ? "about " : "") +
                shown(m.calories, "kcal") +
                " kcal",
              diaryTime(m.eaten, zone),
              m.serving,
              describe(m),
            ].join(", ")}
            accessibilityHint="Edit this entry"
            testID={"meal-" + m.description}
            onPress={() => edit(m)}
            style={[s.line, { minHeight: 48, paddingBottom: 14, gap: 4 }]}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
            >
              <View
                style={{
                  flex: 1,
                  flexDirection: stack ? "column" : "row",
                  gap: stack ? 4 : 12,
                }}
              >
                <Text {...large} style={[s.bold, s.fill]}>
                  {m.description}
                </Text>
                <Text {...large} style={s.bold}>
                  {m.estimated ? "≈ " : ""}
                  {shown(m.calories, "kcal")} kcal
                </Text>
              </View>
              {icon("chevron.right", dim, 13)}
            </View>
            <Text {...large} style={s.small}>
              {diaryTime(m.eaten, zone)} · {m.serving}
            </Text>
            <Text {...large} style={s.small}>
              {nutrients(m, width / fontScale)}
            </Text>
          </Pressable>
        ))}
    </View>
  );
}

export function FoodDiary({
  diary,
  edit,
}: {
  diary: Today | null;
  edit: Edit;
}) {
  const { s } = useTheme();
  // Kept here, so a card that empties and fills again stays as it was.
  const [collapsed, setCollapsed] = useState<(string | null)[]>([]);
  const toggle = (id: string | null) =>
    setCollapsed((ids) =>
      ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
    );
  return (
    <View style={{ gap: 12 }}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.section}>
          Food diary
        </Text>
        <Text style={s.small}>{diary?.entries.length ?? 0} logged</Text>
      </View>
      {diary &&
        (diary.entries.length ? (
          sections(diary).map((group) => (
            <MealCard
              key={group.id === null ? "other" : "slot-" + group.id}
              group={group}
              zone={diary.zone}
              expanded={!collapsed.includes(group.id)}
              toggle={() => toggle(group.id)}
              edit={edit}
            />
          ))
        ) : (
          <View style={s.box}>
            <Text style={s.body}>
              Your first meal will show up here. Log it in chat or use Quick
              add.
            </Text>
          </View>
        ))}
    </View>
  );
}
