import {
  TargetEditor,
  describe,
  numeric,
  validAmount,
  type Draft,
} from "./ui/Targets";
import {
  FoodForm,
  oneServing,
  result,
  validCalories,
  type Draft as FoodDraft,
} from "./ui/FoodForm";
import { readServing } from "./portion";
import {
  catalog,
  keys,
  shown,
  shownTotal,
  type Direction,
  type Nutrient,
} from "./nutrients";
import { share, toSend, type Level, type Reading } from "./activity";
import { ActivityChoice } from "./ui/ActivityChoice";
import { MealSlots, SlotPicker, SlotReminders } from "./ui/MealSlots";
import { ResponseError } from "./outcomes";
import { Diagnostics } from "./ui/Diagnostics";
import * as Apple from "expo-apple-authentication";
import { Account, Connections } from "./ui/Account";
import { Welcome } from "./ui/Welcome";
import { SignIn } from "./ui/SignIn";
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  AccessibilityInfo,
  View,
  Text,
  Pressable,
  ScrollView,
  Modal,
  StatusBar,
  KeyboardAvoidingView,
  RefreshControl,
  AppState,
  Keyboard,
  Alert,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  useFonts,
  Manrope_500Medium,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from "@expo-google-fonts/manrope";
import * as Crypto from "expo-crypto";
import * as Picker from "expo-image-picker";
import Storage from "@react-native-async-storage/async-storage";
import {
  type MealSlot,
  type Regular,
  Today,
  EventRow,
  failure,
  flush,
  Entry,
  Food,
  Message,
  api,
  cache,
  cachedToday,
  scheduleSlots,
  setAlerts,
  day,
  followZone,
  forgetDevice,
  restore,
  Profile,
  Session,
  SignedOut,
  native,
  secret,
  sync,
  exportWhenAsked,
  stopExports,
  androidDemo,
  preview,
} from "./diary";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { ThemeProvider, ThemePicker, useTheme } from "./ui/Theme";
import { Button, Toggle, Field, Locked, confirm, icon } from "./ui/Controls";
import { SettingsMenu, pages, type Page } from "./ui/Settings";
import { Metric, wakingFraction } from "./ui/Metric";
// A meal shows the clock time where it was logged. Answers from an older server are in UTC.
const time = (iso: string, zone: string) => {
  const utc = iso.endsWith("Z");
  return new Date(utc ? iso : iso.slice(0, 19) + "Z").toLocaleTimeString(
    "en-US",
    { hour: "numeric", minute: "2-digit", timeZone: utc ? zone : "UTC" },
  );
};
const noFood: FoodDraft = {
  description: "",
  text: "",
  measure: oneServing,
  calories: "",
  nutrients: {},
};
const errorText = (e: unknown) =>
  e instanceof TypeError && /fetch|network/i.test(e.message)
    ? "Connection lost. Check your diary or retry this entry when you’re back online."
    : e instanceof Error
      ? e.message
      : "Could not refresh. Try again.";
type Panel = Page | "add" | "chat" | "library" | "template" | "regular" | null;
export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Dashboard />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
function Dashboard() {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const [sheet, setSheet] = useState(0);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const subs = [
      Keyboard.addListener("keyboardDidShow", () => setTyping(true)),
      Keyboard.addListener("keyboardDidHide", () => setTyping(false)),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  const { s, ink, dim, green, card, soft, dark, amber, stack } = useTheme();
  const [loaded, fontError] = useFonts({
    Manrope_500Medium,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const [ready, setReady] = useState(false),
    [key, setKey] = useState(""),
    [data, setData] = useState<Today | null>(null);
  const [welcome, setWelcome] = useState(false);
  // The person just deleted their account, so nobody's diary is waiting.
  const [deleted, setDeleted] = useState(false);
  const session = useRef(key);
  session.current = key;
  const readAccount = useCallback(async () => {
    try {
      return await api<Profile>(key, "account");
    } catch (e) {
      // Revoked: `run` clears this person's data, unless someone else is in by now.
      if (e instanceof SignedOut)
        void run(async () => {
          if (session.current === key) throw e;
        }, true);
      throw e;
    }
  }, [key]);
  const [busy, setBusy] = useState(false),
    lock = useRef(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    // The part of `notice` that is about Apple Health, for the welcome flow.
    [healthNotice, setHealthNotice] = useState("");
  function noteHealth(text: string) {
    setNotice(text);
    setHealthNotice(text);
  }
  const [voiceEstimates, setVoiceEstimates] = useState(
    () => native?.voiceEstimates?.() ?? false,
  );
  const [events, setEvents] = useState<EventRow[]>([]);

  function inspect() {
    setPanel("diagnostics");
    void run(async () => {
      await flush(key);
      const result = await api<{ events: EventRow[] }>(key, "diagnostics");
      setEvents(result.events);
    }, true);
  }
  const [panel, setPanel] = useState<Panel>(null),
    openPanel = useRef(panel),
    // Shows active energy on this phone. Counting it is a separate choice.
    [activity, setActivity] = useState(false),
    [write, setWrite] = useState(false),
    [active, setActive] = useState<Reading | null>();
  // Health refused the last read, for example because the phone was locked.
  const [unread, setUnread] = useState(false);
  const [unsent, setUnsent] = useState(false);
  openPanel.current = panel;
  const [slotId, setSlotId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Entry>(),
    [draft, setDraft] = useState(noFood),
    // Nothing was known about the food when the form opened.
    [fresh, setFresh] = useState(true),
    [cal, setCal] = useState(""),
    [list, setList] = useState<Draft[]>([]),
    [mode, setMode] = useState<Direction>("max"),
    [est, setEst] = useState(true),
    [favorite, setFavorite] = useState("");
  const [tab, setTab] = useState<"Ideas" | "Regulars" | "Pantry">("Ideas");
  const [originalName, setOriginalName] = useState("");
  const [available, setAvailable] = useState(true);
  // The slot someone chose, as opposed to one a regular suggested. Null is a
  // choice of no slot, undefined is no choice yet.
  const [picked, setPicked] = useState<string | null>();
  function pickSlot(id: string | null) {
    setSlotId(id);
    setPicked(id);
  }
  const [regular, setRegular] = useState<Regular>();
  // When the meal in the form was started. It is saved on that day, even after midnight.
  // An empty form may have been open for hours, so its meal starts with the typing.
  const [started, setStarted] = useState<Date>();
  // The day a meal being edited is on.
  const [editDay, setEditDay] = useState("");
  const blank =
    !edit &&
    draft.measure?.amount === oneServing.amount &&
    draft.measure.unit === oneServing.unit &&
    draft.measure.per === oneServing.per &&
    ![
      draft.description,
      draft.calories,
      favorite,
      ...Object.values(draft.nutrients),
    ].some((v) => v.trim());
  useEffect(() => {
    if (!blank) setStarted((at) => at ?? new Date());
  }, [blank]);
  // Names the day of the meal in the form once that day is over.
  function pastDay() {
    if (!data || !started) return "";
    const on = edit ? editDay : day(data.zone, started);
    if (on === day(data.zone)) return "";
    return new Date(on).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
  }
  const log = (action: "log_meal" | "log_items", meal: object) =>
    refresh(key, action, {
      id: requestId.current,
      // Also before midnight, so that a retry after it is the same request.
      eaten: started?.toISOString(),
      ...meal,
    });
  const isPantry = tab === "Pantry";
  const library = isPantry ? data?.pantry : data?.saved;
  function template(f?: Food & { name: string; available?: boolean }) {
    open(f);
    setFavorite(f?.name ?? "");
    setOriginalName(f?.name ?? "");
    setAvailable(f?.available ?? true);
    setPanel("template");
  }
  // Several foods are reviewed and logged as separate entries. The form holds one.
  function review(f: Food | Regular, selected?: string | null) {
    const saved = "name" in f ? f : undefined;
    open(
      f,
      undefined,
      selected === undefined ? (saved?.slotId ?? null) : selected,
    );
    // A usual slot must not carry over to the next food tapped.
    setPicked(selected);
    if (!saved?.items) return;
    setRegular(saved);
    setOriginalName(saved.name);
    setTab("Regulars");
    setPanel("regular");
  }
  // Sent without a clear answer, so a retry must repeat the same request.
  const [unsure, setUnsure] = useState(false);
  function logRegular() {
    void run(() =>
      log("log_items", {
        slotId,
        // Send what is on screen, in case the regular has changed since.
        items: regular!.items!.map(
          ({ description, serving, calories, estimated, ...f }) => ({
            description,
            serving,
            calories,
            estimated,
            nutrients: f.nutrients ?? {},
          }),
        ),
      }).catch((e) => {
        const rejected = e instanceof ResponseError && e.status < 500;
        // Rejecting a retry doesn't tell whether the first request was saved.
        setUnsure((before) => before || !rejected);
        throw e;
      }),
    );
  }
  function removeTemplate() {
    const remove = () =>
      void run(() =>
        refresh(key, isPantry ? "remove_pantry" : "remove_saved", {
          name: originalName,
        }),
      );
    const prompt = "Remove " + originalName + " from " + tab + "?";
    if (preview) {
      if (window.confirm(prompt)) remove();
    } else
      Alert.alert(prompt, "Logged meals will stay in your diary.", [
        { text: "Cancel" },
        { text: "Remove", style: "destructive", onPress: remove },
      ]);
  }
  // Decided on the first try to save, so that a retry is the same request.
  const portions = useRef<boolean>(undefined);
  const requestId = useRef(""),
    [messages, setMessages] = useState<Message[]>([]),
    [message, setMessage] = useState(""),
    [photo, setPhoto] = useState<string>(),
    [proposal, setProposal] = useState<Food>();
  const [shownKey, setShownKey] = useState<{ id: string; key: string } | null>(
    null,
  );
  const page = panel && panel in pages ? pages[panel as Page] : null;
  // Leaves the open panel for another one, or closes it.
  function go(to: Panel) {
    const leave = () => {
      // Signed out while the question was open.
      if (session.current !== key) return;
      // Discard an already displayed key. A response arriving after this
      // stays available for its first display on reopening.
      if (panel === "connections") setShownKey(null);
      setError("");
      setSlot(null);
      if (to === "goals") editGoals();
      else setPanel(to);
    };
    if (panel === "goals" && goalForm !== savedForm)
      confirm(
        "Discard your changes?",
        "Your new goals aren’t saved yet.",
        "Discard",
        leave,
      );
    else leave();
  }
  const closePanel = () => go(null);
  function back() {
    if (saving) return;
    if (panel === "slots" && slot) setSlot(null);
    else go(page?.from ?? null);
  }
  // The meal slot being edited.
  const [slot, setSlot] = useState<Partial<MealSlot> | null>(null);
  // A change is on its way. Until it's done, Back waits and Goals can't be opened,
  // so the form never starts from old values or closes under someone typing.
  const [saving, setSaving] = useState(false);
  // The food form that was saved last. Another one can open before the answer.
  const [sent, setSent] = useState("");
  const sending = saving && sent === requestId.current;
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((t) => t + 1), 60000);
    return () => clearInterval(timer);
  }, []);
  const current = data && data.day === day(data.zone) ? data : null;
  // Background refreshes skip while something is running. A choice someone just
  // confirmed waits its turn instead, so it is never silently dropped.
  async function run(
    fn: () => Promise<void>,
    wait = false,
    reportToSetup = false,
  ) {
    const queued = wait && lock.current;
    while (wait && lock.current) {
      await new Promise((r) => setTimeout(r, 100));
      // Whoever asked has signed out since.
      if (session.current !== key) return;
    }
    if (lock.current) {
      if (reportToSetup)
        throw Error("nackly is refreshing. Try again in a moment.");
      return;
    }
    lock.current = true;
    setBusy(true);
    // What it waited for may have failed, and nobody has read that yet.
    if (!queued) setError("");
    try {
      await fn();
    } catch (e) {
      let text = errorText(e);
      if (e instanceof SignedOut)
        await leave().catch((left) => {
          text += " " + errorText(left);
        });
      if (reportToSetup && !(e instanceof SignedOut)) throw Error(text);
      setError(text);
    } finally {
      setBusy(false);
      setSaving(false);
      lock.current = false;
    }
  }
  // Also runs when the server says the session was revoked, so nothing of this
  // person's diary stays on screen, in the widget or on the Watch.
  async function leave(gone = false) {
    setDeleted(gone);
    setShownKey(null);
    setWelcome(false);
    setKey("");
    setData(null);
    setWrite(false);
    setActivity(false);
    counting.current = null;
    setActive(undefined);
    setMessages([]);
    setPhoto(undefined);
    setMessage("");
    setProposal(undefined);
    noteHealth("");
    setEvents([]);
    setPanel(null);
    if (!(await forgetDevice()))
      throw Error(
        "You’re signed out, but the widget may still show old totals. Remove your nackly widgets to clear them.",
      );
  }
  function enter(session: Session) {
    return run(async () => {
      try {
        await forgetDevice();
        await secret.save(session);
      } catch (e) {
        // Don't leave a session behind that this phone can't use.
        await api(session.token, "sign_out", {}).catch(() => {});
        throw e;
      }
      setKey(session.token);
      setWelcome(session.created === true);
      await refresh(session.token);
    });
  }
  // Set once this phone may send the day's activity: which time it was turned on, the
  // day it last sent, and when.
  const counting = useRef<{ id: string; day: string; at: number } | null>(null);
  const count = (id: string, day: string, at: number) => {
    counting.current = { id, day, at };
    return Storage.setItem("counting", JSON.stringify({ id, day }));
  };
  async function refresh(
    k: string,
    action = "today",
    input?: unknown,
    read = activity,
    exp = write,
  ) {
    if (action !== "today") setSaving(true);
    const food = requestId.current;
    let d = await api(k, action, input);
    setData(d);
    // The meal is on an earlier day, so today's diary doesn't show it.
    const savedEarlier = d.logged?.length === 0;
    // Another zone can mean another day, where an open form can't be saved. Wait for it.
    if (action === "today" && !openPanel.current)
      try {
        if (await followZone(k, d.zone)) setData((d = await api(k, action)));
      } catch (e) {
        if (e instanceof SignedOut) throw e;
        // The next refresh tries again.
      }
    noteHealth("");
    // Just chosen on this phone.
    if (counting.current?.id === "" && action === "set_activity" && d.activity)
      await count(d.activity.id, "", 0);
    // Turned off, here or elsewhere, even if it's on again. Sending takes a new choice
    // on this phone.
    if (counting.current && counting.current.id !== d.activity?.id) {
      counting.current = null;
      await Storage.removeItem("counting");
    }
    if (action !== "today" && action !== "set_activity")
      // Only the panel that sent the change closes, not one opened since or goals
      // edited since.
      setPanel((now) =>
        now !== panel ||
        requestId.current !== food ||
        (now === "goals" && form.current !== goalForm)
          ? now
          : [
                "save_pantry",
                "save_meal",
                "remove_saved",
                "remove_pantry",
              ].includes(action)
            ? "library"
            : null,
      );
    const store = () =>
      cache(d).catch(() => {
        failure("widget", "snapshot");
        setNotice("Widget cache unavailable. Check App Groups signing.");
      });
    const hourly = (day: string | null, sent: Reading | null) =>
      native?.countHourly(
        // Only for the choice made on this phone, even if a reply names a newer one.
        counting.current && counting.current.id === d.activity?.id
          ? d.zone
          : null,
        d.activity?.id ?? "",
        share[d.activity?.level ?? "standard"],
        day,
        sent,
      );
    const closed = hourly(null, null);
    // Before reading Health and sending, which iOS may interrupt.
    await store();
    if (native && (read || (counting.current && d.activity))) {
      const early = day(d.zone);
      let reading: Reading | null | undefined;
      try {
        reading = await native.activity(d.zone);
      } catch {
        // Health can't be read while the phone is locked. Keep what was sent.
        failure("health", "activity");
      }
      setActive(reading ?? null);
      setUnread(reading === undefined);
      const last = counting.current;
      // Around midnight, the phone may have read a different day than the server's.
      const sameDay = early === d.day && day(d.zone) === d.day;
      setUnsent(!sameDay);
      const send =
        last && sameDay && reading !== undefined
          ? toSend(reading, d.activity, {
              mine: last.day === d.day || closed === d.day,
              minutes: (Date.now() - last.at) / 60000,
            })
          : undefined;
      if (send !== undefined)
        try {
          // Noted first. The server may store it even if its answer gets lost.
          await count(last!.id, d.day, last!.at);
          hourly(d.day, null);
          const sent = { day: d.day, zone: d.zone };
          d = await api(k, "activity", {
            id: last!.id,
            ...sent,
            reading: send,
          });
          setData(d);
          counting.current!.at = Date.now();
          // An answer for another day or time zone doesn't confirm these totals.
          const kept = d.day === sent.day && d.zone === sent.zone;
          hourly(sent.day, kept ? send : null);
          await store();
        } catch (e) {
          if (e instanceof SignedOut) throw e;
          // It may still arrive, after what the phone sends once Today is closed.
          hourly(d.day, null);
          // The next refresh sends it.
          setUnsent(true);
        }
    }
    try {
      await scheduleSlots(d, k);
    } catch {
      setNotice(
        "Could not schedule meal reminders. Check notification settings.",
      );
    }
    native?.exportWhileClosed(exp);
    if (exp) {
      try {
        const pending = await sync(k);
        if (pending) {
          failure("health", "export");
          noteHealth(
            `Diary saved. Apple Health has ${pending} pending ${pending === 1 ? "change" : "changes"}. Retrying on refresh.`,
          );
        }
      } catch {
        failure("health", "export");
        noteHealth("Diary saved. Apple Health sync will retry on refresh.");
      }
    }
    if (savedEarlier)
      setNotice((now) => `Saved on the day you started it. ${now}`.trimEnd());
    void flush(k);
  }
  const [blocked, setBlocked] = useState(false);
  // Asks iOS whether this person withdrew Today's access to their Apple Account.
  // Unknown, slow and offline answers all count as still allowed.
  async function withdrawn(session: Session) {
    if (!session.apple || !native) return false;
    const state = await Promise.race([
      Apple.getCredentialStateAsync(session.apple).catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), 2000)),
    ]);
    return state === Apple.AppleAuthenticationCredentialState.REVOKED;
  }
  const start = () =>
    run(async () => {
      // Until this succeeds, offer Try again instead of the sign-in form.
      setBlocked(true);
      const session = await restore();
      const [c, r, w, counted] = await Promise.all(
        ["today", "activity", "export", "counting"].map((item) =>
          Storage.getItem(item).catch(() => null),
        ),
      );
      setBlocked(false);
      const k = session?.token;
      if (k) {
        setKey(k);
        setActivity(r === "1");
        setWrite(w === "1");
        try {
          counting.current = counted && { ...JSON.parse(counted), at: 0 };
        } catch {} // Without a readable choice, this phone sends nothing.
        setData(cachedToday(c));
      }
      setReady(true);
      if (!session || !k) return;
      if (await withdrawn(session)) {
        await api(k, "sign_out", {}).catch(() => {});
        throw new SignedOut(
          "nackly no longer has access to your Apple Account. Sign in again.",
        );
      }
      await refresh(k, "today", undefined, r === "1", w === "1");
    }).finally(() => setReady(true));
  useEffect(exportWhenAsked, []);
  // iOS also starts the app for a widget push or an hourly update, which need none
  // of this and could be cut short halfway.
  useEffect(() => {
    if (AppState.currentState !== "background") return void start();
    const sub = AppState.addEventListener("change", (v) => {
      if (v !== "active") return;
      sub.remove();
      void start();
    });
    return () => sub.remove();
  }, []);
  // iOS can start the app in the background while the phone is locked.
  useEffect(() => {
    if (!blocked) return;
    const sub = AppState.addEventListener("change", (v) => {
      if (v === "active") void start();
    });
    return () => sub.remove();
  }, [blocked]);
  useEffect(() => {
    if (!key) return;
    const reload = () => {
      if (AppState.currentState === "active") void run(() => refresh(key));
    };
    const sub = AppState.addEventListener("change", (v) => {
      if (v === "active") reload();
    });
    const interval = setInterval(() => {
      if (data && data.day !== day(data.zone)) {
        // Not read yet for the new day.
        setActive(undefined);
        // An open page stays, with everything typed in it. The library has only the
        // day's figures.
        setPanel((now) => (now === "library" ? null : now));
        if (openPanel.current !== "chat") {
          setMessages([]);
          setMessage("");
          setPhoto(undefined);
          setProposal(undefined);
        }
      }
      reload();
    }, 60000);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [key, data, activity, write]);
  function open(food?: Food, entry?: Entry, selected?: string | null) {
    setUnsure(false);
    setSlotId(entry?.slotId ?? selected ?? null);
    setPicked(selected);
    setEdit(entry);
    setEditDay(data?.day ?? "");
    setStarted(food && new Date());
    requestId.current = Crypto.randomUUID();
    portions.current = undefined;
    setFresh(!food);
    if (!food) setDraft(noFood);
    else {
      const nutrients =
        food.nutrients ??
        (food.protein != null ? { protein: food.protein } : {});
      const portion = food.portion ?? readServing({ ...food, nutrients });
      const values = portion?.reference ?? { ...food, nutrients };
      setDraft({
        description: food.description,
        text: food.serving,
        measure: portion && {
          amount: String(portion.amount),
          unit: portion.unit,
          per: String(portion.reference.amount),
        },
        calories: String(values.calories),
        nutrients: Object.fromEntries(
          Object.entries(values.nutrients).map(([k, v]) => [k, String(v)]),
        ),
      });
    }
    setEst(food?.estimated ?? true);
    setFavorite("");
    setError("");
    setPanel("add");
  }
  const [wake, setWake] = useState("07:00"),
    [sleep, setSleep] = useState("23:00");
  const validHours =
    [wake, sleep].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) &&
    wake < sleep;
  // What Save goals sends, to tell whether anything is unsaved.
  const goalForm = JSON.stringify([cal, mode, list, wake, sleep]);
  const form = useRef("");
  form.current = goalForm;
  // The goals on the server, or on their way there.
  const [savedForm, setSavedForm] = useState("");
  function editGoals() {
    const goals = data?.goals;
    const wake = goals?.wake ?? "07:00",
      sleep = goals?.sleep ?? "23:00",
      cal = String(goals?.calories ?? ""),
      mode = goals?.calorieDirection ?? "max";
    const list: Draft[] =
      data?.targets && (data.targets.length || data.goals)
        ? data.targets.map(({ key, direction, pinned, amount }) => ({
            key,
            direction,
            pinned,
            amount: String(amount),
          }))
        : [
            {
              key: "protein",
              direction: "min",
              amount: String(data?.goals?.protein || ""),
              pinned: true,
            },
          ];
    setWake(wake);
    setSleep(sleep);
    setCal(cal);
    setMode(mode);
    setList(list);
    setSavedForm(JSON.stringify([cal, mode, list, wake, sleep]));
    setError("");
    setPanel("goals");
  }
  const chosen = list.filter((t) => t.amount.trim() !== "");
  const validCal = validCalories(cal);
  const total = result(draft);
  const complete = typeof total !== "string" && !!draft.description.trim();
  const tracked: Nutrient[] = data?.targets?.map((t) => t.key) ?? ["protein"];
  function save() {
    if (typeof total === "string") return;
    const { portion, ...values } = total;
    portions.current ??= !!data?.portions;
    // On iPhone, a locked field that has the keyboard still takes typing.
    Keyboard.dismiss();
    setSent(requestId.current);
    void run(async () => {
      const food = {
        description: draft.description.trim(),
        ...values,
        estimated: est,
        ...(portions.current && { portion }),
      };
      if (panel === "template") {
        await refresh(key, isPantry ? "save_pantry" : "save_meal", {
          name: favorite.trim(),
          ...food,
          ...(isPantry ? { available } : {}),
        });
        return;
      }
      const entry = {
        ...food,
        ...(data?.slots && (slotId || edit?.slotId) ? { slotId } : {}),
        favorite: favorite.trim() || undefined,
      };
      if (edit)
        await refresh(key, "update_meal", {
          id: edit.id,
          revision: edit.revision,
          ...entry,
        });
      else await log("log_meal", entry);
      setProposal(undefined);
    });
  }
  async function authorize(exporting: boolean, workouts = false) {
    if (!native) throw Error("Install a native iOS build to use Health.");
    try {
      await native.authorize(exporting, tracked, workouts);
    } catch (e) {
      failure("health", "authorize");
      throw e;
    }
  }
  const reads = !counting.current
    ? "off"
    : unread
      ? "failed"
      : unsent
        ? "unsent"
        : active === null
          ? "none"
          : "waiting";
  function countActivity(
    level: Level | "off",
    calories?: number,
    setup = false,
  ) {
    return run(
      async () => {
        setSaving(true);
        // Choosing the current level again is how a phone starts reading. Another level
        // only changes what counts. iOS asks only for what it hasn't asked before.
        const on = data?.activity;
        if (
          level !== "off" &&
          (!on || (!counting.current && level === on.level))
        ) {
          await authorize(false, true);
          await count("", "", 0);
        }
        try {
          await refresh(key, "set_activity", { level, calories });
        } catch (e) {
          if (!(e instanceof ResponseError) || e.status !== 409) throw e;
          // Turned off elsewhere meanwhile. Setup then offers to turn it on.
          await refresh(key);
          if (!setup) throw e;
        }
      },
      false,
      setup,
    );
  }
  function toggle(v: boolean, exporting: boolean, setup = false) {
    return run(
      async () => {
        noteHealth("");
        if (v) await authorize(exporting);
        await Storage.setItem(exporting ? "export" : "activity", v ? "1" : "0");
        if (exporting && !v) stopExports();
        if (exporting) setWrite(v);
        else setActivity(v);
        try {
          await refresh(
            key,
            "today",
            undefined,
            exporting ? activity : v,
            exporting ? v : write,
          );
        } catch (e) {
          // The choice is saved already. Don't report it as a failed change.
          if (!setup || e instanceof SignedOut) throw e;
          noteHealth(
            "Your choice is saved, but your diary couldn’t refresh. nackly will try again.",
          );
        }
      },
      false,
      setup,
    );
  }
  function send() {
    void run(async () => {
      const reply = await api<{ reply: string; meal?: Food }>(key, "chat", {
        message,
        photo,
        history: messages.slice(-8),
      });
      setMessages([
        ...messages,
        { role: "user", content: message || "Meal photo" },
        { role: "assistant", content: reply.reply },
      ]);
      setPhoto(undefined);
      setMessage("");
      setProposal(reply.meal);
    });
  }
  // Siri and Apple Health need the iPhone app.
  const health = !!native;
  const warning =
    error || notice ? (
      <Text
        accessibilityRole="alert"
        // In the food editor it stays beside Save, which needs its room.
        maxFontSizeMultiplier={
          panel === "add" || panel === "template" ? 1.5 : undefined
        }
        style={s.warn}
      >
        {error || notice}
      </Text>
    ) : null;
  const late = (panel === "add" || panel === "regular") && pastDay();
  const lateText =
    late &&
    (edit
      ? `This meal is from ${late}. That day is over, so you can’t save changes or remove it.`
      : `You started this meal on ${late}. It will be saved on that day.`);
  const lateNote = lateText && <Text style={s.warn}>{lateText}</Text>;
  const calField = (
    <Field
      key="calories"
      label="Calories · kcal"
      numeric
      value={cal}
      set={setCal}
    />
  );
  const foodForm = (slot?: React.ReactNode) => (
    <>
      <FoodForm
        // Opens again for each food.
        key={requestId.current}
        draft={draft}
        change={(changes) => setDraft((now) => ({ ...now, ...changes }))}
        tracked={tracked}
        estimated={est}
        fresh={fresh}
        slot={slot}
      />
      <Toggle text="Estimated values" value={est} change={setEst} />
    </>
  );
  // Stays above the keyboard, with any problem beside the button that caused it.
  const footer = (text: string, disabled: boolean) => (
    <View
      style={{
        paddingHorizontal: 20,
        paddingTop: 10,
        paddingBottom: typing ? 10 : Math.max(insets.bottom, 10),
        gap: 10,
      }}
    >
      {warning}
      {/* The keyboard leaves no room for the full summary. */}
      {typing && typeof total !== "string" && (
        <Text maxFontSizeMultiplier={1.5} style={s.bold}>
          {est ? "≈ " : ""}
          {shown(total.calories, "kcal")} kcal
          {total.nutrients.protein !== undefined &&
            ` · ${shown(total.nutrients.protein, "g")} g protein`}
        </Text>
      )}
      <View style={s.row}>
        {/* It can't take back a save that is on its way. */}
        <Button
          muted
          text="Cancel"
          largest={1.5}
          press={closePanel}
          disabled={sending}
        />
        <View style={{ flex: 1 }}>
          <Button
            text={text}
            largest={1.5}
            press={save}
            disabled={busy || !complete || disabled}
          />
        </View>
      </View>
    </View>
  );
  // iOS has no live regions.
  useEffect(() => {
    if (lateText && !preview)
      AccessibilityInfo.announceForAccessibility(lateText);
  }, [lateText]);
  if (!ready || (!loaded && !fontError))
    return <ActivityIndicator style={s.screen} color={green} />;
  if (!key)
    return (
      <SafeAreaView testID="today-screen" edges={["bottom"]} style={s.screen}>
        <SignIn
          busy={busy}
          enter={enter}
          retry={blocked ? start : undefined}
          warning={warning}
          deleted={deleted}
        />
      </SafeAreaView>
    );
  if (welcome)
    return (
      <Welcome
        today={current}
        account={readAccount}
        close={() => {
          setWelcome(false);
          // The person may have logged a meal by chat while setup was open.
          void run(async () => {
            if (session.current === key) await refresh(key);
          }, true);
        }}
        write={(patch) =>
          run(() => refresh(key, "welcome_goals", patch), false, true)
        }
        health={
          native
            ? {
                reading: reads,
                exporting: write,
                export: (on) => toggle(on, true, true),
                count: (level, calories) =>
                  countActivity(level, calories, true),
                notice: healthNotice,
              }
            : undefined
        }
      />
    );
  const dayGoal = current?.activity?.goal ?? current?.goals?.calories ?? 1;
  return (
    <SafeAreaView testID="today-screen" style={s.screen}>
      <ScrollView
        refreshControl={
          <RefreshControl
            tintColor={ink}
            refreshing={busy && !panel}
            onRefresh={() => run(() => refresh(key))}
          />
        }
        contentContainerStyle={s.page}
      >
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.small}>
              {new Date().toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
                timeZone: data?.zone,
              })}
            </Text>
            <Text
              // Any larger, and "nackly" breaks in the middle.
              maxFontSizeMultiplier={(width - 98) / 122}
              style={s.h}
            >
              {androidDemo || preview ? "nackly · Demo" : "nackly"}
            </Text>
          </View>
          <Pressable
            accessibilityLabel="Settings"
            style={s.circle}
            onPress={() => go("settings")}
          >
            {icon("slider.horizontal.3", ink)}
          </Pressable>
        </View>
        {!panel && warning}
        {current?.goals ? (
          <LinearGradient
            colors={card}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={s.card}
          >
            <Metric
              marker={wakingFraction(
                current.zone,
                current.goals.wake,
                current.goals.sleep,
              )}
              value={current.calories}
              goal={dayGoal}
              direction={current.goals.calorieDirection}
              activity={current.activity}
            />
            {(
              current.targets ?? [
                {
                  key: "protein" as const,
                  amount: current.goals.protein,
                  total: current.protein,
                  direction: "min" as const,
                  unknown: 0,
                },
              ]
            ).map((t) => (
              <React.Fragment key={t.key}>
                <View style={{ height: 1, backgroundColor: "#ffffff25" }} />
                <Metric
                  nutrient={t.key}
                  direction={t.direction}
                  unknown={t.unknown}
                  marker={Math.min(1, current.calories / dayGoal)}
                  value={t.total}
                  goal={t.amount}
                />
              </React.Fragment>
            ))}
          </LinearGradient>
        ) : current ? (
          <>
            <Button
              text="Set daily goals"
              disabled={saving}
              press={editGoals}
            />
            {current.targets?.map((t) => (
              <Text key={t.key} style={s.body}>
                {catalog[t.key][0]} ·{" "}
                {shownTotal(t.total, catalog[t.key][1], t.unknown)} /{" "}
                {shown(t.amount, catalog[t.key][1])} {catalog[t.key][1]} ·{" "}
                {t.direction}
              </Text>
            ))}
          </>
        ) : (
          <Button text="Refresh today" press={() => run(() => refresh(key))} />
        )}
        {current?.slots && (
          <SlotReminders
            slots={current.slots}
            add={(id) => open(undefined, undefined, id)}
          />
        )}
        {activity && (
          <View style={[s.group, s.box]}>
            {icon("flame.fill", dark ? amber : "#bc622c")}
            <Text style={[s.bold, s.fill]}>Active energy</Text>
            <Text style={s.body}>
              {current && active != null
                ? shown(Math.round(active.moving + active.other), "kcal") +
                  " kcal"
                : "Unavailable"}
            </Text>
          </View>
        )}
        {current && (
          <Text style={s.small}>
            Updated {time(current.asOf, current.zone)} ·{" "}
            {current.zone.replaceAll("_", " ")}
          </Text>
        )}
        {current && (
          <View style={s.row}>
            {(["Ideas", "Regulars", "Pantry"] as const).map((t) => (
              <Pressable
                key={t}
                accessibilityRole="button"
                style={{ paddingVertical: 12 }}
                onPress={() => {
                  setTab(t);
                  setError("");
                  setPanel("library");
                }}
              >
                <Text style={s.bold}>{t === "Ideas" ? "I’m hungry" : t}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <View style={s.row}>
          <Text style={s.section}>Food diary</Text>
          <Text style={s.small}>{current?.entries.length || 0} logged</Text>
        </View>
        {current && (
          <View style={s.box}>
            {!current.entries.length && (
              <Text style={s.body}>
                Your first meal will show up here. Log it in chat or use Quick
                add.
              </Text>
            )}
            {current.entries.map((m, i) => (
              <Pressable
                key={m.id}
                testID={"meal-" + m.description}
                onPress={() => open(m, m)}
                style={[s.group, i > 0 && s.line]}
              >
                <View style={[s.fill, { gap: 4 }]}>
                  <Text style={s.bold}>{m.description}</Text>
                  <Text style={s.small}>
                    {m.slotId
                      ? (current.slots?.find((slot) => slot.id === m.slotId)
                          ?.name ?? "") + " · "
                      : ""}
                    {time(m.eaten, current.zone)} · {m.serving}
                  </Text>
                </View>
                <View
                  style={{
                    alignItems: stack ? "flex-start" : "flex-end",
                    gap: 4,
                  }}
                >
                  <Text style={s.bold}>
                    {m.estimated ? "≈ " : ""}
                    {shown(m.calories, "kcal")} kcal
                  </Text>
                  <Text style={s.small}>{describe(m)}</Text>
                </View>
                {!stack && icon("chevron.right", dim, 13)}
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
      <View style={[s.group, { paddingHorizontal: 20, paddingVertical: 10 }]}>
        <View style={s.fill}>
          <Button text="＋  Quick add" press={() => open()} />
        </View>
        {current?.chatEnabled && (
          <Button muted text="Chat" press={() => setPanel("chat")} />
        )}
      </View>
      <Modal
        visible={!!panel}
        presentationStyle="pageSheet"
        onDismiss={() =>
          StatusBar.setBarStyle(dark ? "light-content" : "dark-content")
        }
        animationType={preview ? "none" : "slide"}
        // Android's Back button goes up a page. On an iPhone this is a swipe down.
        onRequestClose={androidDemo && page?.from ? back : closePanel}
      >
        <KeyboardAvoidingView
          style={s.screen}
          // Android makes room for the keyboard itself. Padding too would stay after it.
          behavior={androidDemo ? undefined : "padding"}
          // The sheet starts below the top of the screen and ends at its bottom.
          onLayout={(e) => setSheet(e.nativeEvent.layout.height)}
          keyboardVerticalOffset={sheet && Math.max(0, height - sheet)}
        >
          <ScrollView
            key={page?.title}
            contentContainerStyle={s.page}
            keyboardShouldPersistTaps="handled"
          >
            <View style={s.row}>
              {page?.from && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  style={s.circle}
                  accessibilityState={{ disabled: saving }}
                  disabled={saving}
                  onPress={back}
                >
                  {icon("chevron.left", saving ? dim : ink)}
                </Pressable>
              )}
              <Text
                accessibilityRole="header"
                // Larger, the longest word no longer fits beside the buttons.
                maxFontSizeMultiplier={page?.from ? 1.5 : undefined}
                style={[s.section, { flex: 1 }]}
              >
                {page
                  ? page.title
                  : panel === "add"
                    ? edit
                      ? "Edit food"
                      : "Quick add"
                    : panel === "chat"
                      ? "Meal chat"
                      : panel === "library"
                        ? tab === "Ideas"
                          ? "I’m hungry"
                          : tab === "Regulars"
                            ? "Regular meals"
                            : "Pantry"
                        : panel === "regular"
                          ? "Regular meal"
                          : panel === "template"
                            ? (originalName ? "Edit " : "New ") +
                              (isPantry ? "pantry item" : "regular meal")
                            : ""}
              </Text>
              <Pressable
                accessibilityLabel="Close"
                style={s.circle}
                onPress={closePanel}
              >
                {icon("xmark", ink)}
              </Pressable>
            </View>
            {panel !== "add" && panel !== "template" && warning}
            {panel === "slots" && data?.slots && (
              <MealSlots
                slots={data.slots}
                counted={!!current}
                draft={slot}
                setDraft={setSlot}
                busy={busy}
                save={(action, body) => run(() => refresh(key, action, body))}
                pushAvailable={!!data.pushAvailable}
                toggle={(value) => run(() => setAlerts(key, data, value))}
              />
            )}
            {panel === "diagnostics" && (
              <Diagnostics events={events} busy={busy} inspect={inspect} />
            )}
            {panel === "connections" && (
              <Connections
                shown={shownKey}
                setShown={setShownKey}
                token={key}
                busy={busy}
                run={run}
                error={error}
              />
            )}
            {panel === "account" && (
              <Account
                token={key}
                busy={busy}
                run={run}
                error={error}
                changed={() => refresh(key)}
                leave={leave}
              />
            )}
            {panel === "library" &&
              (tab === "Ideas" ? (
                <>
                  <Text style={s.body}>
                    {current?.goals
                      ? "In stock, ranked by your remaining minimums and checked against your limits."
                      : "Available portions from your pantry. Set goals to match them to your day."}
                  </Text>
                  {!current?.suggestions?.length && (
                    <Text style={s.bold}>
                      {current?.pantry?.some((i) => i.available)
                        ? "No full portions fit the remaining budget."
                        : "Add something you have on hand to get ideas."}
                    </Text>
                  )}
                  {current?.suggestions?.map((idea, i) => {
                    const parts = idea.names.map((name) =>
                      current.pantry!.find((item) => item.name === name)!,
                    );
                    const serving = parts.map((p) => p.serving).join(" + ");
                    const description = parts
                      .map((p) => p.description)
                      .join(" + ");
                    return (
                      <View key={i} style={s.box}>
                        <Text style={s.bold}>{idea.names.join(" + ")}</Text>
                        <Text style={s.body}>{serving}</Text>
                        <Text style={s.bold}>
                          {idea.estimated ? "≈ " : ""}
                          {shown(idea.calories, "kcal")} kcal · {describe(idea)}
                        </Text>
                        {!!idea.risks?.length && (
                          <Text style={s.warn}>
                            Limit uncertain ·{" "}
                            {idea.risks.map((k) => catalog[k][0]).join(", ")}
                          </Text>
                        )}
                        <Button
                          muted
                          text="Review portion"
                          press={() =>
                            open({
                              ...idea,
                              description: description.slice(0, 160),
                              serving: serving.slice(0, 160),
                              portion:
                                parts.length === 1
                                  ? parts[0].portion
                                  : undefined,
                            })
                          }
                        />
                      </View>
                    );
                  })}
                  <Button text="Manage pantry" press={() => setTab("Pantry")} />
                </>
              ) : (
                <>
                  <Text style={s.body}>
                    {isPantry
                      ? "Keep portions you have on hand here. Out-of-stock items won’t appear in ideas."
                      : "Save meals you eat often. Review the portion each time you log one."}
                  </Text>
                  <Button
                    text={isPantry ? "Add pantry item" : "Add regular meal"}
                    press={() => template()}
                  />
                  {library?.map((f) => (
                    <View style={s.box} key={f.name}>
                      <Text style={s.bold}>{f.name}</Text>
                      <Text style={s.body}>
                        {f.description} · {f.serving}
                      </Text>
                      <Text style={s.small}>
                        {f.estimated ? "≈ " : ""}
                        {shown(f.calories, "kcal")} kcal · {describe(f)}
                        {"available" in f && !f.available
                          ? " · Out of stock"
                          : ""}
                      </Text>
                      <View style={s.row}>
                        {"items" in f && f.items ? (
                          <Button
                            muted
                            text="Review foods"
                            press={() => review(f)}
                          />
                        ) : (
                          <>
                            <Button
                              muted
                              text="Edit"
                              press={() => template(f)}
                            />
                            <Button
                              muted
                              text="Review portion"
                              press={() => review(f)}
                            />
                          </>
                        )}
                      </View>
                    </View>
                  ))}
                </>
              ))}
            {panel === "regular" && regular?.items && (
              <>
                {lateNote}
                <Text style={s.bold}>{regular.name}</Text>
                <Text style={s.body}>
                  Each food is logged as its own entry, so you can correct one
                  without changing the rest.
                </Text>
                {regular.items.map((f, i) => (
                  <View style={s.box} key={i}>
                    <Text style={s.bold}>{f.description}</Text>
                    <Text style={s.body}>{f.serving}</Text>
                    <Text style={s.small}>
                      {f.estimated ? "≈ " : ""}
                      {shown(f.calories, "kcal")} kcal · {describe(f)}
                    </Text>
                  </View>
                ))}
                <SlotPicker
                  slots={data?.slots ?? []}
                  value={slotId}
                  change={pickSlot}
                  locked={busy || unsure}
                />
                {unsure && (
                  <Text style={s.small}>
                    This may already be logged. Log it again to finish, then
                    change the slot in your diary.
                  </Text>
                )}
                <Button
                  text={"Log " + regular.items.length + " foods"}
                  disabled={busy}
                  press={logRegular}
                />
                <Text style={s.small}>
                  To change these foods, ask Claude or ChatGPT to update this
                  regular.
                </Text>
                <Button
                  muted
                  text="Remove from list"
                  press={removeTemplate}
                  disabled={busy}
                />
              </>
            )}
            {panel === "template" && (
              <Locked.Provider value={sending}>
                {originalName ? (
                  <Text style={s.bold}>{originalName}</Text>
                ) : (
                  <Field label="Name" value={favorite} set={setFavorite} />
                )}
                {foodForm()}
                {isPantry && (
                  <Toggle
                    text="In stock"
                    value={available}
                    change={setAvailable}
                  />
                )}
                {!!originalName && (
                  <Button
                    muted
                    text="Remove from list"
                    press={removeTemplate}
                    disabled={busy}
                  />
                )}
              </Locked.Provider>
            )}
            {panel === "add" && (
              <Locked.Provider value={sending}>
                {lateNote}
                {!edit && !!(data?.saved.length || data?.frequent.length) && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {[...(data?.saved || []), ...(data?.frequent || [])].map(
                      (f, i) => (
                        <Button
                          key={i}
                          muted
                          text={"name" in f ? String(f.name) : f.description}
                          press={() => review(f, picked)}
                        />
                      ),
                    )}
                  </ScrollView>
                )}
                {foodForm(
                  <SlotPicker
                    slots={data?.slots ?? []}
                    value={slotId}
                    change={pickSlot}
                  />,
                )}
                <Field
                  label="Save as a favorite · optional"
                  value={favorite}
                  set={setFavorite}
                />
                {!!favorite.trim() && (
                  <Text style={s.small}>
                    Use a new name. Edit existing favorites in Regulars.
                  </Text>
                )}
                {edit && (
                  <Button
                    muted
                    text="Delete item"
                    disabled={busy || !!late}
                    press={() =>
                      confirm(
                        "Delete this item?",
                        edit.description,
                        "Delete",
                        () =>
                          void run(() =>
                            refresh(key, "remove_meal", {
                              id: edit.id,
                              revision: edit.revision,
                            }),
                          ),
                      )
                    }
                  />
                )}
              </Locked.Provider>
            )}
            {panel === "settings" && (
              <>
                <SettingsMenu
                  hidden={
                    androidDemo
                      ? ["activity", "account", "connections"]
                      : health
                        ? []
                        : ["activity"]
                  }
                  disabled={saving ? ["goals"] : []}
                  open={go}
                />
                <View style={s.group}>
                  {!androidDemo && (
                    <View style={s.fill}>
                      <Button
                        muted
                        text="Review setup"
                        disabled={busy}
                        press={() => {
                          closePanel();
                          setWelcome(true);
                        }}
                      />
                    </View>
                  )}
                  <View style={s.fill}>
                    <Button muted text="Diagnostics" press={inspect} />
                  </View>
                </View>
                {process.env.EXPO_PUBLIC_TODAY_BUILD && (
                  <Text style={s.small}>
                    Build {process.env.EXPO_PUBLIC_TODAY_BUILD}
                  </Text>
                )}
              </>
            )}
            {panel === "goals" && (
              <>
                {!!current?.activity && (
                  <Text style={s.small}>
                    Calories are your base. Activity is added on top.
                  </Text>
                )}
                <View style={s.group}>{calField}</View>
                <TargetEditor
                  mode={mode}
                  setMode={setMode}
                  list={list}
                  setList={setList}
                />
                <Text style={s.bold}>Waking hours</Text>
                <View style={s.group}>
                  <Field label="Wake · 24h" value={wake} set={setWake} />
                  <Field label="Bedtime · 24h" value={sleep} set={setSleep} />
                </View>
                <Text style={s.small}>
                  {validHours
                    ? "The calorie marker follows these hours. Nutrient markers follow calories eaten."
                    : "Enter two times like 07:00 and 23:00, with bedtime later the same day."}
                </Text>
                <Button
                  text="Save goals"
                  disabled={
                    busy ||
                    !validCal ||
                    !Number(cal) ||
                    chosen.some(
                      (t) => !validAmount(t.amount) || !numeric(t.amount),
                    ) ||
                    !validHours
                  }
                  press={() =>
                    run(() => {
                      setSavedForm(goalForm);
                      return refresh(key, "set_goals", {
                        calories: Number(cal),
                        calorieDirection: mode,
                        targets: chosen.map((t) => ({
                          ...t,
                          amount: numeric(t.amount),
                        })),
                        wake,
                        sleep,
                      }).catch((e) => {
                        setSavedForm("");
                        throw e;
                      });
                    })
                  }
                />
                {current?.slots && (
                  <Button
                    muted
                    text="Meal slots"
                    disabled={saving}
                    press={() => go("slots")}
                  />
                )}
              </>
            )}
            {panel === "activity" && (
              <>
                <Text style={s.section}>Count activity</Text>
                <ActivityChoice
                  goal={data?.goals?.calories ?? null}
                  activity={
                    data?.activity
                      ? {
                          ...data.activity,
                          // Yesterday's amount says nothing about today.
                          ...(!current && { calories: null }),
                        }
                      : null
                  }
                  reading={reads}
                  busy={busy}
                  save={(level, calories) =>
                    void countActivity(level, calories)
                  }
                />
                <Text style={s.section}>Apple Health</Text>
                <Toggle
                  text="Show active energy"
                  value={activity}
                  change={(v) => toggle(v, false)}
                />
                <Toggle
                  text="Export food diary"
                  value={write}
                  change={(v) => toggle(v, true)}
                />
                <Text style={s.small}>
                  Sync calories and known HealthKit nutrients, including past
                  meals and corrections. Turning this off leaves existing
                  samples in Health.
                </Text>
              </>
            )}
            {panel === "siri" && (
              <>
                {health && (
                  <>
                    <Text style={s.section}>Siri</Text>
                    <Toggle
                      text="Estimate meals on this iPhone"
                      value={voiceEstimates}
                      change={(value) => {
                        native?.setVoiceEstimates(value);
                        setVoiceEstimates(value);
                      }}
                    />
                    <Text style={s.small}>
                      Say “Log a meal in nackly” or “Manage a favorite in
                      nackly.” When Apple Intelligence is unavailable or off,
                      Siri asks for calories. Review estimates before saving.
                    </Text>
                  </>
                )}
                <ThemePicker />
              </>
            )}
            {panel === "chat" && (
              <>
                <Text style={s.small}>
                  Send your message, selected photo and diary to OpenAI for an
                  estimate. Use keyboard dictation for voice. Review before
                  saving.
                </Text>
                {messages.map((m, i) => (
                  <Text
                    key={i}
                    style={[
                      s.body,
                      s.box,
                      m.role === "user" && { backgroundColor: soft },
                    ]}
                  >
                    {m.content}
                  </Text>
                ))}
                {proposal && (
                  <Button
                    text={
                      "Review · " +
                      shown(proposal.calories, "kcal") +
                      " kcal · " +
                      describe(proposal)
                    }
                    press={() => open(proposal)}
                  />
                )}
                <Field
                  label="Describe a meal or ask about today"
                  value={message}
                  set={setMessage}
                />
                <Button
                  muted
                  text={photo ? "Remove photo" : "Choose photo"}
                  press={() =>
                    run(async () => {
                      if (photo) {
                        setPhoto(undefined);
                        return;
                      }
                      const p = await Picker.launchImageLibraryAsync({
                        mediaTypes: ["images"],
                        quality: 0.4,
                        base64: true,
                      });
                      if (!p.canceled) {
                        const b = p.assets[0].base64;
                        if (!b || b.length > 4200000)
                          throw Error("Choose a smaller photo.");
                        setPhoto(b);
                      }
                    })
                  }
                />
                <Button
                  text={busy ? "Thinking…" : "Send"}
                  disabled={busy || (!message.trim() && !photo)}
                  press={send}
                />
              </>
            )}
          </ScrollView>
          {panel === "add" &&
            footer(edit ? "Save changes" : "Log meal", !!edit && !!late)}
          {panel === "template" &&
            footer(
              isPantry ? "Save pantry item" : "Save regular meal",
              !favorite.trim() ||
                (!originalName &&
                  !!library?.some(
                    (f) =>
                      f.name.toLowerCase() === favorite.trim().toLowerCase(),
                  )),
            )}
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
