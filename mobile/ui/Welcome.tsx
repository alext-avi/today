import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Today } from "../diary";
import { readConnections } from "../connections";
import {
  complications,
  exportText,
  goalRequest,
  phrases,
  startingGoals,
  unknown,
  validCalories,
  validHours,
  validProtein,
  watchText,
  widgetText,
} from "../welcome";
import { Button, Field, Toggle } from "./Controls";
import { useTheme } from "./Theme";

type Goals = NonNullable<ReturnType<typeof goalRequest>>;
export type Health = {
  activity: boolean;
  exporting: boolean;
  // Today's active energy, or null when Health returned nothing.
  active: number | null;
  change: (on: boolean, exporting: boolean) => Promise<void>;
};
const steps = ["Goals", "Siri", "Apple Watch", "Widgets"] as const;

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  const { s, soft } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          minWidth: 30,
          height: 30,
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
      accessibilityLiveRegion="polite"
      style={[s.bold, { backgroundColor: soft, padding: 14, borderRadius: 14 }]}
    >
      {text}
    </Text>
  );
}

// Every screen can be skipped. `save` and `health.change` must reject on failure,
// so the flow stays on the screen and shows the reason.
export function Welcome({
  today,
  name,
  save,
  close,
  health,
  check = readConnections,
}: {
  today: Today | null;
  name?: string;
  save: (goals: Goals) => Promise<unknown>;
  close: () => void;
  health?: Health;
  check?: typeof readConnections;
}) {
  const { s, green, soft } = useTheme();
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState(() => startingGoals(today));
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
  async function run(work: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const set = (key: keyof typeof fields) => (value: string) =>
    setFields((f) => ({ ...f, [key]: value }));
  const goals = goalRequest(today, fields);
  const hint = !fields.calories.trim()
    ? ""
    : !validCalories(fields.calories)
      ? "Enter calories as a whole number from 1 to 50,000."
      : !validProtein(fields.protein)
        ? "Enter protein in grams, or leave it blank."
        : !validHours(fields.wake, fields.sleep)
          ? "Enter two times like 07:00 and 23:00, with bedtime later the same day."
          : "";
  const last = step === steps.length - 1;
  const status = (text: string) => (
    <Status text={checked ? text : "Checking…"} />
  );
  const heading = (text: string) => (
    <Text accessibilityRole="header" style={s.h}>
      {text}
    </Text>
  );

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

          {step === 0 && (
            <>
              {heading(name ? `Welcome, ${name}` : "Welcome to Today")}
              <Text style={s.body}>
                Choose your own daily goals. They stay fixed until you change
                them, whatever your activity.
              </Text>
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
                Your calorie pace follows these hours. Add more nutrients, or
                switch between minimum and maximum, in Settings.
              </Text>
              {!!hint && <Text style={s.warn}>{hint}</Text>}
            </>
          )}

          {step === 1 && (
            <>
              {heading("Ask Siri")}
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
              {heading("See today on your wrist")}
              {status(watchText(links.watch))}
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
              {heading("Keep it on your Home Screen")}
              {status(widgetText(links.widgets))}
              <View style={s.box}>
                <Step n={1}>
                  Touch and hold an empty part of your Home Screen.
                </Step>
                <Step n={2}>Tap Edit, then Add Widget.</Step>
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
                    change={(on) => void run(() => health.change(on, false))}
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
                      void run(() => health.change(on, true).finally(look))
                    }
                  />
                  {health.exporting && checked && (
                    <Text style={s.small}>
                      {exportText(links.healthExport)}
                    </Text>
                  )}
                  <Text style={s.small}>
                    Activity never changes your goals.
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
                    await save(goals!);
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
