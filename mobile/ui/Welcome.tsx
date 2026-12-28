import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Today } from "../diary";
import { readConnections } from "../connections";
import {
  afterSave,
  complications,
  exportText,
  goalPatch,
  phrases,
  startingGoals,
  unknown,
  validCalories,
  validHours,
  validProtein,
  type GoalFields,
  type GoalPatch,
  watchText,
  widgetText,
} from "../welcome";
import { Button, Field, Toggle } from "./Controls";
import { useTheme } from "./Theme";

export type Health = {
  activity: boolean;
  exporting: boolean;
  // Today's active energy, or null when Health returned nothing.
  active: number | null;
  change: (on: boolean, exporting: boolean) => Promise<void>;
};
// The native error has no readable text.
const healthError =
  "Couldn’t change this. Check your connection and Today’s access in the Health app, then try again.";
const steps = ["Goals", "Siri", "Apple Watch", "Widgets"] as const;

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  const { s, soft } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          minWidth: 30,
          minHeight: 30,
          alignSelf: "flex-start",
          borderRadius: 15,
          backgroundColor: soft,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={s.bold}>{n}</Text>
      </View>
      <Text style={[s.body, { flex: 1 }]}>{children}</Text>
    </View>
  );
}
function Status({ text }: { text: string }) {
  const { s, soft } = useTheme();
  return (
    <Text
      style={[s.bold, { backgroundColor: soft, padding: 14, borderRadius: 14 }]}
    >
      {text}
    </Text>
  );
}

// Every screen can be skipped. `write` and `health.change` must reject on failure,
// including when the app is busy, so the flow stays put instead of moving on.
export function Welcome({
  today,
  name,
  write,
  close,
  health,
  check = readConnections,
}: {
  today: Today | null;
  name?: string;
  write: (goal: GoalPatch) => Promise<unknown>;
  close: () => void;
  health?: Health;
  check?: typeof readConnections;
}) {
  const { s, green, soft } = useTheme();
  const [step, setStep] = useState(0);
  // Fixed when the diary first loads, so later refreshes can't look like edits.
  const [start, setStart] = useState<GoalFields | null>(null);
  const [fields, setFields] = useState<GoalFields | null>(null);
  if (today && !start) {
    setStart(startingGoals(today));
    setFields(startingGoals(today));
  }
  const [links, setLinks] = useState(unknown);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const scroll = useRef<ScrollView>(null);

  const look = useCallback(async () => {
    setLinks(await check().catch(() => unknown));
    setChecked(true);
  }, [check]);
  // People leave to add a widget or install the Watch app. Check again on return.
  useEffect(() => {
    void look();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void look();
    });
    return () => sub.remove();
  }, [look]);

  function go(next: number) {
    setError("");
    if (next >= steps.length) return close();
    setStep(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function run(work: () => Promise<unknown>, message?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        message ?? (e instanceof Error ? e.message : "Something went wrong."),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const set =
    (key: "calories" | "protein" | "wake" | "sleep") => (value: string) =>
      !lock.current && setFields((f) => f && { ...f, [key]: value });
  const goals = start && fields && goalPatch(start, fields);
  const hint = !fields?.calories.trim()
    ? ""
    : !validCalories(fields.calories)
      ? "Enter calories as a whole number from 1 to 50,000."
      : !validProtein(fields.protein)
        ? "Enter protein in grams, or leave it blank."
        : !validHours(fields.wake, fields.sleep)
          ? "Enter two times like 07:00 and 23:00, with bedtime later the same day."
          : "";
  const last = step === steps.length - 1;
  const title = [
    name ? `Welcome, ${name}` : "Welcome to Today",
    "Ask Siri",
    "See today on your wrist",
    "Keep it on your Home Screen",
  ][step];
  const status =
    step < 2
      ? ""
      : !checked
        ? "Checking…"
        : step === 2
          ? watchText(links.watch)
          : widgetText(links.widgets);
  // iOS has no live regions. Say the new screen, and its status when it changes.
  useEffect(() => {
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(`${title}. ${status}`);
  }, [title, status]);

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.page}
        >
          <View style={s.row}>
            <Text style={s.small}>
              {`Step ${step + 1} of ${steps.length} · ${steps[step]}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close setup"
              disabled={busy}
              onPress={close}
              hitSlop={8}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text style={s.bold}>Close</Text>
            </Pressable>
          </View>
          <View
            aria-hidden
            accessibilityElementsHidden
            style={{ flexDirection: "row", gap: 6 }}
          >
            {steps.map((title, i) => (
              <View
                key={title}
                style={{
                  flex: 1,
                  height: 5,
                  borderRadius: 3,
                  backgroundColor: i <= step ? green : soft,
                }}
              />
            ))}
          </View>

          <Text accessibilityRole="header" style={s.h}>
            {title}
          </Text>

          {step === 0 && (
            <>
              <Text style={s.body}>
                Choose your own daily goals. They stay fixed until you change
                them, whatever your activity.
              </Text>
              {fields ? (
                <>
                  <Field
                    label="Calories · kcal"
                    numeric
                    value={fields.calories}
                    set={set("calories")}
                  />
                  <Field
                    label="Protein · g · optional"
                    numeric
                    value={fields.protein}
                    set={set("protein")}
                  />
                  <Text style={s.bold}>Waking hours</Text>
                  <View style={s.group}>
                    <Field
                      label="Wake · 24h"
                      value={fields.wake}
                      set={set("wake")}
                    />
                    <Field
                      label="Bedtime · 24h"
                      value={fields.sleep}
                      set={set("sleep")}
                    />
                  </View>
                  <Text style={s.small}>
                    Your calorie pace follows these hours. Add more nutrients,
                    or switch between minimum and maximum, in Settings.
                  </Text>
                </>
              ) : (
                <Text style={s.body}>
                  Your diary hasn’t loaded yet. Wait a moment, or skip this and
                  set goals later in Settings.
                </Text>
              )}
              {!!hint && <Text style={s.warn}>{hint}</Text>}
            </>
          )}

          {step === 1 && (
            <>
              <Text style={s.body}>
                On your iPhone, say “Siri,” then one of these. Siri reads back a
                meal or change and waits for you to confirm before saving it.
              </Text>
              {phrases.map((group) => (
                <View key={group.title} style={s.box}>
                  <Text style={s.bold}>{group.title}</Text>
                  {group.say.map((phrase) => (
                    <Text key={phrase} style={s.body}>
                      “{phrase}”
                    </Text>
                  ))}
                </View>
              ))}
              <Text style={s.small}>
                Unlock your iPhone if Siri asks. On Apple Watch, Siri only
                checks progress. Today can’t tell whether you’ve tried a phrase,
                so try one when you’re ready.
              </Text>
            </>
          )}

          {step === 2 && (
            <>
              <Status text={status} />
              <Text style={s.body}>
                Your Watch shows daily totals only, never your meals.
              </Text>
              <View style={s.box}>
                <Step n={1}>
                  In the Watch app on your iPhone, find Today under Available
                  Apps and tap Install. It may already be there if your Watch
                  installs apps automatically.
                </Step>
                <Step n={2}>Open Today on your iPhone once to sync.</Step>
                <Step n={3}>
                  On your Watch, touch and hold the watch face, tap Edit and
                  swipe to Complications. Tap a rectangular slot and choose
                  Today.
                </Step>
                <Step n={4}>
                  {`Pick ${complications[0]}, ${complications[1]} or ${complications[2]}.`}
                </Step>
              </View>
              <Text style={s.small}>
                Not every watch face has a rectangular slot. Today can’t see
                which complications you’ve added.
              </Text>
            </>
          )}

          {step === 3 && (
            <>
              <Status text={status} />
              <View style={s.box}>
                <Step n={1}>
                  Touch and hold an empty part of your Home Screen.
                </Step>
                <Step n={2}>
                  Tap Edit, then Add Widget. On iOS 17, tap the + button
                  instead.
                </Step>
                <Step n={3}>
                  Search for Today, choose the small or medium size and tap Add
                  Widget.
                </Step>
              </View>
              {health && (
                <View style={s.box}>
                  <Text style={s.bold}>Apple Health · optional</Text>
                  <Toggle
                    text="Show active energy"
                    value={health.activity}
                    change={(on) =>
                      void run(() => health.change(on, false), healthError)
                    }
                  />
                  {health.activity && (
                    <Text style={s.small}>
                      {health.active === null
                        ? "Active energy unavailable"
                        : `${Math.round(health.active)} kcal active today`}
                    </Text>
                  )}
                  <Toggle
                    text="Export food diary"
                    value={health.exporting}
                    change={(on) =>
                      void run(
                        () => health.change(on, true).finally(look),
                        healthError,
                      )
                    }
                  />
                  {checked &&
                    (health.exporting || links.healthExport === "denied") && (
                      <Text style={s.small}>
                        {exportText(links.healthExport)}
                      </Text>
                    )}
                  <Text style={s.small}>
                    Activity never changes your goals. Export includes past
                    meals. Turning it off leaves existing samples in Health.
                  </Text>
                </View>
              )}
            </>
          )}

          {!!error && (
            <Text accessibilityRole="alert" style={s.warn}>
              {error}
            </Text>
          )}
          {step === 0 ? (
            <>
              <Button
                text={busy ? "Saving…" : "Save goals"}
                disabled={busy || !goals}
                press={() =>
                  void run(async () => {
                    if (Object.keys(goals!).length) await write(goals!);
                    setStart(afterSave(start!, fields!));
                    go(1);
                  })
                }
              />
              <Button
                muted
                text="Skip for now"
                disabled={busy}
                press={() => go(1)}
              />
            </>
          ) : (
            <>
              <Button
                text={last ? "Finish" : "Next"}
                disabled={busy}
                press={() => go(step + 1)}
              />
              <Button
                muted
                text="Back"
                disabled={busy}
                press={() => go(step - 1)}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
