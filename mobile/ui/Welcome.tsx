import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { endpoint, preview, type Profile, type Today } from "../diary";
import { copy, readConnections } from "../connections";
import {
  afterSave,
  chatApps,
  chatText,
  complications,
  exportText,
  goalPatch,
  phrases,
  sampleMeal,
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
import type { Level } from "../activity";
import { ActivityChoice, type Reads } from "./ActivityChoice";
import { Button, Field, Toggle } from "./Controls";
import { useTheme } from "./Theme";

export type Health = {
  reading: Reads;
  exporting: boolean;
  export: (on: boolean) => Promise<void>;
  count: (level: Level | "off", calories?: number) => Promise<void>;
  // What is still waiting to sync, after a change that was saved.
  notice?: string;
};
// The native error has no readable text.
const healthError =
  "Couldn’t change this. Check your connection and nackly’s access in the Health app, then try again.";
const steps = [
  "Goals",
  "Activity",
  "Claude and ChatGPT",
  "Siri",
  "Apple Watch",
  "Widgets",
] as const;
const address = endpoint + "/mcp";
const copyError = "Couldn’t copy. Touch and hold the address instead.";
const shareError = "Couldn’t share the address. Try Copy address instead.";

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
      <Text style={[s.body, { flex: 1, minWidth: 0 }]}>{children}</Text>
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

// Every screen can be skipped. `write` and the `health` changes must reject on failure,
// including when the app is busy, so the flow stays put instead of moving on.
export function Welcome({
  today,
  account,
  write,
  close,
  health,
  check = readConnections,
}: {
  today: Today | null;
  // Keep this stable between renders. It runs again whenever it changes.
  account: () => Promise<Profile>;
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
  // null until it loads, and access stays null if it can't.
  const [profile, setProfile] = useState<{
    name?: string | null;
    access: Profile["access"] | null;
  } | null>(null);
  const [copied, setCopied] = useState<"" | "yes" | "failed" | "shareFailed">(
    "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const scroll = useRef<ScrollView>(null);

  // Only the latest check of each kind counts, or a slow old one could undo it.
  const latest = useRef({ account: 0, phone: 0 });
  const lookOnline = useCallback(async () => {
    const turn = ++latest.current.account;
    const next = await account().catch(() => null);
    if (turn !== latest.current.account) return;
    setProfile((p) =>
      next
        ? { name: next.firstName, access: next.access }
        : { name: p?.name, access: null },
    );
  }, [account]);
  const look = useCallback(async () => {
    // Apart, so a slow connection doesn't hold up what the phone knows.
    void lookOnline();
    const turn = ++latest.current.phone;
    const next = await check().catch(() => unknown);
    if (turn !== latest.current.phone) return;
    setLinks(next);
    setChecked(true);
  }, [lookOnline, check]);
  // People connect a chat app on a computer with this step open beside them.
  useEffect(() => {
    if (step !== 2) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const wait = () => {
      timer = setTimeout(async () => {
        if (AppState.currentState === "active") await lookOnline();
        if (!stopped) wait();
      }, 10000);
    };
    wait();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [step, lookOnline]);
  // People leave to connect a chat app, add a widget or install the Watch app.
  // Check again on return.
  useEffect(() => {
    void look();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void look();
    });
    return () => sub.remove();
  }, [look]);

  function go(next: number) {
    setError("");
    setCopied("");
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
  // The activity step has its own yes and no.
  const asking = step === 1 && !!health && !!today?.goals && !today.activity;
  const title = [
    profile?.name ? `Welcome, ${profile.name}` : "Welcome to nackly",
    "Count your activity",
    "Connect Claude or ChatGPT",
    "Ask Siri",
    "See today on your wrist",
    "Keep it on your Home Screen",
  ][step];
  const status =
    step < 2 || step === 3
      ? ""
      : step === 2
        ? profile
          ? chatText(profile.access)
          : "Checking…"
        : !checked
          ? "Checking…"
          : step === 4
            ? watchText(links.watch)
            : widgetText(links.widgets);
  // iOS has no live regions. Say the new screen, and its status when it changes.
  // The greeting gains a name late, which isn't a new screen.
  const spoken = step === 0 ? "Welcome to nackly" : title;
  useEffect(() => {
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(`${spoken}. ${status}`);
  }, [spoken, status]);
  useEffect(() => {
    if (!copied) return;
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        copied === "yes"
          ? "Copied"
          : copied === "shareFailed"
            ? shareError
            : copyError,
      );
    if (copied !== "yes") return;
    const timer = setTimeout(() => setCopied(""), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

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
                them. Next, you can choose to add calories for activity.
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
              <Text style={s.body}>Eat more on days you move more.</Text>
              {!today ? (
                <Text style={s.body}>
                  Your diary hasn’t loaded yet. Wait a moment, or skip this and
                  choose later in Settings.
                </Text>
              ) : health ? (
                <ActivityChoice
                  goal={today.goals?.calories ?? null}
                  activity={today.activity ?? null}
                  reading={health.reading}
                  busy={busy}
                  skip={() => go(step + 1)}
                  save={(level, calories) =>
                    void run(async () => {
                      await health.count(level, calories);
                      if (!calories) return;
                      // Going back to Goals must show the new base.
                      const base = { calories: String(calories) };
                      setStart((g) => g && { ...g, ...base });
                      setFields((g) => g && { ...g, ...base });
                    }, healthError)
                  }
                />
              ) : (
                <Text style={s.body}>
                  Apple Health isn’t available here. Your goals stay as they
                  are.
                </Text>
              )}
              {!!health?.notice && (
                <Text accessibilityRole="alert" style={s.warn}>
                  {health.notice}
                </Text>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <Status text={status} />
              <Text style={s.body}>
                Choose one service below. Add nackly on its website to log meals
                by chat. Reconnect with Apple after 30 days.
              </Text>
              <Button muted text="Skip chat setup" press={() => go(3)} />
              <View style={s.box}>
                <Text style={s.bold}>Your nackly address</Text>
                <Text style={s.body} selectable testID="mcp-address">
                  {address}
                </Text>
                <Button
                  text={copied === "yes" ? "Copied" : "Copy address"}
                  press={() =>
                    void copy(address).then(
                      () => setCopied("yes"),
                      () => setCopied("failed"),
                    )
                  }
                />
                {(copied === "failed" || copied === "shareFailed") && (
                  <Text accessibilityRole="alert" style={s.warn}>
                    {copied === "shareFailed" ? shareError : copyError}
                  </Text>
                )}
                {!preview && (
                  <Button
                    muted
                    text="Send to my computer"
                    press={() =>
                      void Share.share({ message: address }).then(
                        () => setCopied(""),
                        () => setCopied("shareFailed"),
                      )
                    }
                  />
                )}
              </View>
              {chatApps.map((app) => (
                <View key={app.name} style={s.box}>
                  <Text style={s.bold}>{app.name}</Text>
                  {app.steps.map((text, i) => (
                    <Step key={text} n={i + 1}>
                      {text}
                    </Step>
                  ))}
                  <Text style={s.small}>{app.note}</Text>
                </View>
              ))}
              <View style={s.box}>
                <Text style={s.bold}>Try your first meal</Text>
                <Text style={s.body} selectable>
                  “{sampleMeal}”
                </Text>
                <Text style={s.small}>
                  Replace the example with what you actually ate. Allow the chat
                  app to use nackly if it asks, then close setup to see your
                  diary.
                </Text>
              </View>
            </>
          )}

          {step === 3 && (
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
                checks progress. nackly can’t tell whether you’ve tried a
                phrase, so try one when you’re ready.
              </Text>
            </>
          )}

          {step === 4 && (
            <>
              <Status text={status} />
              <Text style={s.body}>
                Your Watch shows daily totals only, never your meals.
              </Text>
              <View style={s.box}>
                <Step n={1}>
                  In the Watch app on your iPhone, find nackly under Available
                  Apps and tap Install. It may already be there if your Watch
                  installs apps automatically.
                </Step>
                <Step n={2}>Open nackly on your iPhone once to sync.</Step>
                <Step n={3}>
                  On your Watch, touch and hold the watch face, tap Edit and
                  swipe to Complications. Tap a rectangular slot and choose
                  nackly.
                </Step>
                <Step n={4}>
                  {`Pick ${complications[0]}, ${complications[1]} or ${complications[2]}.`}
                </Step>
              </View>
              <Text style={s.small}>
                Not every watch face has a rectangular slot. nackly can’t see
                which complications you’ve added.
              </Text>
            </>
          )}

          {step === 5 && (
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
                  Search for nackly, choose the small or medium size and tap Add
                  Widget.
                </Step>
              </View>
              {health && (
                <View style={s.box}>
                  <Text style={s.bold}>Apple Health · optional</Text>
                  <Toggle
                    text="Export food diary"
                    value={health.exporting}
                    change={(on) =>
                      void run(
                        () => health.export(on).finally(look),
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
                  {!!health.notice && (
                    <Text accessibilityRole="alert" style={s.warn}>
                      {health.notice}
                    </Text>
                  )}
                  <Text style={s.small}>
                    Export includes past meals. Turning it off leaves existing
                    samples in Health.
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
              {!asking && (
                <Button
                  text={last ? "Finish" : "Next"}
                  disabled={busy}
                  press={() => go(step + 1)}
                />
              )}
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
