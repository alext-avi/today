import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Modal,
  KeyboardAvoidingView,
  RefreshControl,
  AppState,
  Switch,
  Alert,
  ActivityIndicator,
  StatusBar,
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
  Today,
  EventRow,
  failure,
  flush,
  Entry,
  Food,
  Message,
  api,
  cache,
  day,
  disconnect,
  native,
  secret,
  sync,
  endpoint,
  preview,
} from "./diary";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
const green = "#143f35",
  ink = "#183e35",
  dim = "#60756c",
  amber = "#ffbd65",
  mint = "#8be6bd",
  paper = "#f6f6ef";
type Icon = React.ComponentProps<typeof SymbolView>["name"];
const icon = (name: Icon, color = ink, size = 20) =>
  preview ? (
    <Text style={{ color, fontSize: size }}>
      {name === "chevron.right"
        ? "›"
        : name === "xmark"
          ? "×"
          : name === "sun.max.fill"
            ? "☀"
            : "⚙"}
    </Text>
  ) : (
    <SymbolView name={name} tintColor={color} size={size} />
  );
const round = (x: number) => Math.round(x * 10) / 10;
const time = (iso: string, zone: string) =>
  new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  });
const errorText = (e: unknown) =>
  e instanceof TypeError && /fetch|network/i.test(e.message)
    ? "Connection lost. Check your diary or retry this entry when you’re back online."
    : e instanceof Error
      ? e.message
      : "Could not refresh. Try again.";
function Button({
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
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        s.btn,
        muted && { backgroundColor: "#e6ede6" },
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      <Text style={[s.bold, { color: muted ? ink : "white" }]}>{text}</Text>
    </Pressable>
  );
}
function Field({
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
  return (
    <View style={{ gap: 7, flex: 1 }}>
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
function Toggle({
  text,
  value,
  change,
}: {
  text: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <View style={s.row}>
      <Text style={[s.bold, { flex: 1 }]}>{text}</Text>
      <Switch
        value={value}
        onValueChange={change}
        trackColor={{ true: green }}
      />
    </View>
  );
}
function wakingFraction(zone: string, wake = "07:00", sleep = "23:00") {
  const time = new Intl.DateTimeFormat("en-GB", {
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  }).format(new Date());
  const minutes = (v: string) =>
    Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
  return Math.max(
    0,
    Math.min(
      1,
      (minutes(time) - minutes(wake)) / (minutes(sleep) - minutes(wake)),
    ),
  );
}
function Metric({
  marker,
  value,
  goal,
  protein = false,
}: {
  value: number;
  goal: number;
  protein?: boolean;
  marker: number;
}) {
  const color = protein ? mint : amber,
    unit = protein ? "g" : "kcal",
    diff = round(goal - value);
  return (
    <View style={{ gap: 9 }}>
      <View style={s.row}>
        <Text style={[s.bold, { color: "white" }]}>
          {protein ? "Protein" : "Calories"}
        </Text>
        <Text style={[s.small, { color: "#d5e5dc" }]}>
          {value} / {goal} {unit}
        </Text>
      </View>
      <View style={s.track}>
        <View
          style={{
            backgroundColor: color,
            height: 9,
            borderRadius: 6,
            width: (Math.min(100, (value / goal) * 100) + "%") as `${number}%`,
          }}
        />
        <View
          style={{
            position: "absolute",
            height: 17,
            width: 3,
            top: -4,
            borderRadius: 2,
            backgroundColor: "white",
            left: (marker * 100 + "%") as `${number}%`,
            marginLeft: -1.5,
          }}
        />
      </View>
      <Text style={[s.small, { color: "#d5e5dc" }]}>
        {protein ? "At this intake" : "By now"} ·{" "}
        {protein ? round(goal * marker) : Math.round(goal * marker)} {unit}
        {protein && round(goal * marker - value) > 0
          ? " · " + round(goal * marker - value) + " g behind"
          : ""}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
        <Text style={[s.h, { fontSize: protein ? 27 : 43, color }]}>
          {Math.abs(diff).toLocaleString("en-US")}
        </Text>
        <Text style={[s.bold, { color }]}>
          {unit} {diff < 0 ? "over" : "left"}
        </Text>
      </View>
    </View>
  );
}
type Panel =
  "diagnostics" | "add" | "settings" | "chat" | "library" | "template" | null;
export default function App() {
  return (
    <SafeAreaProvider>
      <Dashboard />
    </SafeAreaProvider>
  );
}
function Dashboard() {
  const [loaded, fontError] = useFonts({
    Manrope_500Medium,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const [ready, setReady] = useState(false),
    [key, setKey] = useState(""),
    [draft, setDraft] = useState(""),
    [data, setData] = useState<Today | null>(null);
  const [busy, setBusy] = useState(false),
    lock = useRef(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [issues, setIssues] = useState(false);
  const [source, setSource] = useState("All");
  function inspect() {
    setPanel("diagnostics");
    void run(async () => {
      await flush(key);
      const result = await api<{ events: EventRow[] }>(key, "diagnostics");
      setEvents(result.events);
    });
  }
  const [panel, setPanel] = useState<Panel>(null),
    [activity, setActivity] = useState(false),
    [write, setWrite] = useState(false),
    [active, setActive] = useState<number | null>(null);
  const [edit, setEdit] = useState<Entry>(),
    [desc, setDesc] = useState(""),
    [portion, setPortion] = useState(""),
    [cal, setCal] = useState(""),
    [pro, setPro] = useState(""),
    [est, setEst] = useState(true),
    [favorite, setFavorite] = useState("");
  const [tab, setTab] = useState<"Ideas" | "Regulars" | "Pantry">("Ideas");
  const [originalName, setOriginalName] = useState("");
  const [available, setAvailable] = useState(true);
  const isPantry = tab === "Pantry";
  const library = isPantry ? data?.pantry : data?.saved;
  function template(f?: Food & { name: string; available?: boolean }) {
    open(f);
    setFavorite(f?.name ?? "");
    setOriginalName(f?.name ?? "");
    setAvailable(f?.available ?? true);
    setPanel("template");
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
  const requestId = useRef(""),
    [messages, setMessages] = useState<Message[]>([]),
    [message, setMessage] = useState(""),
    [photo, setPhoto] = useState<string>(),
    [proposal, setProposal] = useState<Food>();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((t) => t + 1), 60000);
    return () => clearInterval(timer);
  }, []);
  const current = data && data.day === day(data.zone) ? data : null;
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function refresh(
    k: string,
    action = "today",
    input?: unknown,
    read = activity,
    exp = write,
  ) {
    const d = await api(k, action, input);
    if (!key) {
      await secret.save(k);
      setKey(k);
      setDraft("");
    }
    setData(d);
    setNotice("");
    if (action !== "today")
      setPanel(
        ["save_pantry", "save_meal", "remove_saved", "remove_pantry"].includes(
          action,
        )
          ? "library"
          : null,
      );
    try {
      await cache(d, k);
    } catch {
      failure("widget", "snapshot");
      setNotice("Widget cache unavailable. Check App Groups signing.");
    }
    if (read && native) {
      try {
        setActive(await native.activity(d.zone));
      } catch {
        failure("health", "activity");
        setActive(null);
      }
    }
    if (exp) {
      try {
        await sync(k);
      } catch {
        failure("health", "export");
        setNotice("Diary saved. Apple Health sync will retry on refresh.");
      }
    }
    void flush(k);
  }
  useEffect(() => {
    void run(async () => {
      const [k, c, r, w] = await Promise.all([
        secret.read(),
        Storage.getItem("today"),
        Storage.getItem("activity"),
        Storage.getItem("export"),
      ]);
      setReady(true);
      if (k) {
        setKey(k);
        setActivity(r === "1");
        setWrite(w === "1");
        if (c) setData(JSON.parse(c));
        await refresh(k, "today", undefined, r === "1", w === "1");
      }
    }).finally(() => setReady(true));
  }, []);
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
        setData(null);
        setActive(null);
        setMessages([]);
        setProposal(undefined);
        setPanel(null);
      }
      reload();
    }, 60000);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [key, data, activity, write]);
  function open(food?: Food, entry?: Entry) {
    setEdit(entry);
    requestId.current = Crypto.randomUUID();
    setDesc(food?.description || "");
    setPortion(food?.serving || "1 serving");
    setCal(food ? String(food.calories) : "");
    setPro(food ? String(food.protein) : "");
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
  function settings() {
    setWake(data?.goals?.wake ?? "07:00");
    setSleep(data?.goals?.sleep ?? "23:00");
    setCal(String(data?.goals?.calories ?? ""));
    setPro(String(data?.goals?.protein ?? ""));
    setError("");
    setPanel("settings");
  }
  const nutrients = () => ({
    calories: Number(cal),
    protein: Number(pro.replace(",", ".")),
  });
  const valid =
    !!cal.trim() &&
    !!pro.trim() &&
    Number.isInteger(Number(cal)) &&
    Number(cal) >= 0 &&
    nutrients().protein >= 0;
  function save() {
    void run(async () => {
      const food = {
        description: desc.trim(),
        serving: portion.trim(),
        ...nutrients(),
        estimated: est,
      };
      if (panel === "template") {
        await refresh(key, isPantry ? "save_pantry" : "save_meal", {
          name: favorite.trim(),
          ...food,
          ...(isPantry ? { available } : {}),
        });
        return;
      }
      if (favorite.trim())
        await api(key, "save_meal", { name: favorite.trim(), ...food });
      await refresh(
        key,
        edit ? "update_meal" : "log_meal",
        edit
          ? { id: edit.id, revision: edit.revision, ...food }
          : { id: requestId.current, ...food },
      );
      setProposal(undefined);
    });
  }
  function toggle(v: boolean, exporting: boolean) {
    void run(async () => {
      if (v) {
        if (!native) throw Error("Install a native iOS build to use Health.");
        try {
          await native.authorize(exporting);
        } catch (e) {
          failure("health", "authorize");
          throw e;
        }
      }
      await Storage.setItem(exporting ? "export" : "activity", v ? "1" : "0");
      if (exporting) setWrite(v);
      else setActivity(v);
      await refresh(
        key,
        "today",
        undefined,
        exporting ? activity : v,
        exporting ? v : write,
      );
    });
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
  const warning =
    error || notice ? (
      <Text accessibilityRole="alert" style={s.warn}>
        {error || notice}
      </Text>
    ) : null;
  const fields = (
    <View style={s.row}>
      <Field label="Calories · kcal" numeric value={cal} set={setCal} />
      <Field label="Protein · g" numeric value={pro} set={setPro} />
    </View>
  );
  if (!ready || (!loaded && !fontError))
    return <ActivityIndicator style={s.screen} color={green} />;
  if (!key)
    return (
      <SafeAreaView style={s.screen}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[s.page, { paddingTop: 80 }]}
        >
          {icon("sun.max.fill", green, 48)}
          <Text style={s.h}>{preview ? "Today · Demo" : "Today"}</Text>
          <Text style={s.body}>
            Your calories and protein, one day at a time.
          </Text>
          <Text style={s.small}>{endpoint || "No server configured"}</Text>
          <Field
            label="Private owner key"
            secure
            value={draft}
            set={setDraft}
          />
          {warning}
          <Button
            text={busy ? "Connecting…" : "Connect"}
            disabled={!draft.trim() || busy}
            press={() => run(() => refresh(draft.trim()))}
          />
        </ScrollView>
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={s.screen}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={busy && !panel}
            onRefresh={() => run(() => refresh(key))}
          />
        }
        contentContainerStyle={s.page}
      >
        <View style={s.row}>
          <View>
            <Text style={s.small}>
              {new Date().toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
                timeZone: data?.zone,
              })}
            </Text>
            <Text style={s.h}>{preview ? "Today · Demo" : "Today"}</Text>
          </View>
          <Pressable
            accessibilityLabel="Settings"
            style={s.circle}
            onPress={settings}
          >
            {icon("slider.horizontal.3")}
          </Pressable>
        </View>
        {!panel && warning}
        {current?.goals ? (
          <LinearGradient
            colors={["#174c3f", "#10372f"]}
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
              goal={current.goals.calories}
            />
            <View style={{ height: 1, backgroundColor: "#ffffff25" }} />
            <Metric
              protein
              marker={Math.min(1, current.calories / current.goals.calories)}
              value={current.protein}
              goal={current.goals.protein}
            />
          </LinearGradient>
        ) : current ? (
          <Button text="Set daily goals" press={settings} />
        ) : (
          <Button text="Refresh today" press={() => run(() => refresh(key))} />
        )}
        {activity && (
          <View style={[s.row, s.box]}>
            {icon("flame.fill", "#bc622c")}
            <Text style={[s.bold, { flex: 1 }]}>Active energy</Text>
            <Text style={s.body}>
              {current && active != null
                ? Math.round(active) + " kcal"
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
                style={[s.row, i > 0 && s.line]}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.bold}>{m.description}</Text>
                  <Text style={s.small}>
                    {time(m.eaten, current.zone)} · {m.serving}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={s.bold}>
                    {m.estimated ? "≈ " : ""}
                    {m.calories} kcal
                  </Text>
                  <Text style={s.small}>{m.protein} g protein</Text>
                </View>
                {icon("chevron.right", dim, 13)}
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
      <View style={[s.row, { paddingHorizontal: 20, paddingVertical: 10 }]}>
        <View style={{ flex: 1 }}>
          <Button text="＋  Quick add" press={() => open()} />
        </View>
        {current?.chatEnabled && (
          <Button muted text="Chat" press={() => setPanel("chat")} />
        )}
      </View>
      <Modal
        visible={!!panel}
        presentationStyle="pageSheet"
        animationType={preview ? "none" : "slide"}
        onRequestClose={() => setPanel(null)}
      >
        <KeyboardAvoidingView style={s.screen} behavior="padding">
          <ScrollView
            contentContainerStyle={s.page}
            keyboardShouldPersistTaps="handled"
          >
            <View style={s.row}>
              <Text style={s.section}>
                {panel === "diagnostics"
                  ? "Diagnostics"
                  : panel === "add"
                    ? edit
                      ? "Edit meal"
                      : "Quick add"
                    : panel === "settings"
                      ? "Settings"
                      : panel === "chat"
                        ? "Meal chat"
                        : panel === "library"
                          ? tab === "Ideas"
                            ? "I’m hungry"
                            : tab === "Regulars"
                              ? "Regular meals"
                              : "Pantry"
                          : panel === "template"
                            ? (originalName ? "Edit " : "New ") +
                              (isPantry ? "pantry item" : "regular meal")
                            : ""}
              </Text>
              <Pressable
                accessibilityLabel="Close"
                style={s.circle}
                onPress={() => setPanel(null)}
              >
                {icon("xmark")}
              </Pressable>
            </View>
            {warning}
            {panel === "diagnostics" && (
              <>
                <Text style={s.small}>
                  Latest 100 events · up to 7 days. No food, prompts or
                  nutrition values.
                </Text>
                <ScrollView
                  horizontal
                  contentContainerStyle={{ gap: 8 }}
                  showsHorizontalScrollIndicator={false}
                >
                  {["All", ...new Set(events.map((e) => e.source))].map((t) => (
                    <Button
                      key={t}
                      text={t}
                      muted={source !== t}
                      press={() => setSource(t)}
                    />
                  ))}
                </ScrollView>
                <Toggle text="Issues only" value={issues} change={setIssues} />
                <Button
                  text="Refresh diagnostics"
                  muted
                  disabled={busy}
                  press={inspect}
                />
                {!busy &&
                  !events.some(
                    (e) =>
                      (source === "All" || source === e.source) &&
                      (!issues || e.status >= 400 || e.status === 204),
                  ) && <Text style={s.body}>No matching events.</Text>}
                {events
                  .filter(
                    (e) =>
                      (source === "All" || source === e.source) &&
                      (!issues || e.status >= 400 || e.status === 204),
                  )
                  .map((e, i) => (
                    <View style={[s.box, { gap: 6 }]} key={e.id + i}>
                      <View style={s.row}>
                        <Text style={[s.bold, { flex: 1 }]}>
                          {e.source} · {e.operation}
                        </Text>
                        <Text
                          style={[
                            s.bold,
                            { color: e.status >= 400 ? "#9a451d" : green },
                          ]}
                        >
                          {e.status === 304
                            ? "Cached"
                            : e.status === 204
                              ? "Unavailable"
                              : e.status}
                        </Text>
                      </View>
                      <Text style={s.small} selectable>
                        {new Date(e.at).toLocaleString()} · {e.duration} ms ·{" "}
                        {e.id.slice(0, 8)}
                      </Text>
                    </View>
                  ))}
              </>
            )}
            {panel === "library" &&
              (tab === "Ideas" ? (
                <>
                  <Text style={s.body}>
                    {current?.goals
                      ? "In stock and within today’s calories, ranked for your remaining protein."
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
                          {idea.calories} kcal · {idea.protein} g protein
                        </Text>
                        {idea.after && (
                          <Text style={s.small}>
                            After this · {idea.after.calories} kcal left ·{" "}
                            {idea.after.protein > 0
                              ? idea.after.protein + " g protein left"
                              : "Protein goal met"}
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
                        {f.calories} kcal · {f.protein} g protein
                        {"available" in f && !f.available
                          ? " · Out of stock"
                          : ""}
                      </Text>
                      <View style={s.row}>
                        <Button muted text="Edit" press={() => template(f)} />
                        <Button
                          muted
                          text="Review portion"
                          press={() => open(f)}
                        />
                      </View>
                    </View>
                  ))}
                </>
              ))}
            {panel === "template" && (
              <>
                {originalName ? (
                  <Text style={s.bold}>{originalName}</Text>
                ) : (
                  <Field label="Name" value={favorite} set={setFavorite} />
                )}
                <Field label="Food" value={desc} set={setDesc} />
                <Field label="Portion" value={portion} set={setPortion} />
                {fields}
                <Toggle text="Estimated values" value={est} change={setEst} />
                {isPantry && (
                  <Toggle
                    text="In stock"
                    value={available}
                    change={setAvailable}
                  />
                )}
                <Button
                  text={isPantry ? "Save pantry item" : "Save regular meal"}
                  press={save}
                  disabled={
                    busy ||
                    !valid ||
                    !desc.trim() ||
                    !portion.trim() ||
                    !favorite.trim() ||
                    (!originalName &&
                      !!library?.some(
                        (f) =>
                          f.name.toLowerCase() ===
                          favorite.trim().toLowerCase(),
                      ))
                  }
                />
                {!!originalName && (
                  <Button
                    muted
                    text="Remove from list"
                    press={removeTemplate}
                    disabled={busy}
                  />
                )}
              </>
            )}
            {panel === "add" && (
              <>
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
                          press={() => open(f)}
                        />
                      ),
                    )}
                  </ScrollView>
                )}
                <Field label="Food" value={desc} set={setDesc} />
                <Field label="Portion" value={portion} set={setPortion} />
                {fields}
                <Toggle text="Estimated values" value={est} change={setEst} />
                <Field
                  label="Save as a favorite · optional"
                  value={favorite}
                  set={setFavorite}
                />
                <Button
                  text={edit ? "Save changes" : "Log meal"}
                  disabled={busy || !valid || !desc.trim() || !portion.trim()}
                  press={save}
                />
                {edit && (
                  <Button
                    muted
                    text="Remove meal"
                    disabled={busy}
                    press={() =>
                      preview
                        ? window.confirm("Remove this meal?") &&
                          run(() =>
                            refresh(key, "remove_meal", {
                              id: edit.id,
                              revision: edit.revision,
                            }),
                          )
                        : Alert.alert("Remove this meal?", edit.description, [
                            { text: "Cancel" },
                            {
                              text: "Remove",
                              style: "destructive",
                              onPress: () =>
                                run(() =>
                                  refresh(key, "remove_meal", {
                                    id: edit.id,
                                    revision: edit.revision,
                                  }),
                                ),
                            },
                          ])
                    }
                  />
                )}
              </>
            )}
            {panel === "settings" && (
              <>
                <Text style={s.bold}>Fixed daily goals</Text>
                {fields}
                <Text style={s.bold}>Waking hours</Text>
                <View style={s.row}>
                  <Field label="Wake · 24h" value={wake} set={setWake} />
                  <Field label="Bedtime · 24h" value={sleep} set={setSleep} />
                </View>
                <Text style={s.small}>
                  {validHours
                    ? "The calorie marker follows these hours in " +
                      data?.zone +
                      ". Protein follows calories eaten."
                    : "Enter two times like 07:00 and 23:00, with bedtime later the same day."}
                </Text>
                <Button
                  text="Save goals"
                  disabled={
                    busy ||
                    !valid ||
                    !nutrients().calories ||
                    !nutrients().protein ||
                    !validHours
                  }
                  press={() =>
                    run(() =>
                      refresh(key, "set_goals", {
                        ...nutrients(),
                        wake,
                        sleep,
                      }),
                    )
                  }
                />
                <Button muted text="Diagnostics" press={inspect} />
                {!preview && (
                  <>
                    <Text style={s.section}>Apple Health</Text>
                    <Toggle
                      text="Show active energy"
                      value={activity}
                      change={(v) => toggle(v, false)}
                    />
                    <Text style={s.small}>
                      Activity stays on your phone and never changes your goals.
                    </Text>
                    <Toggle
                      text="Export food diary"
                      value={write}
                      change={(v) => toggle(v, true)}
                    />
                    <Text style={s.small}>
                      Sync all recorded calories and protein, including past
                      meals and corrections. Turning this off leaves existing
                      samples in Health.
                    </Text>
                    <Button
                      muted
                      text="Disconnect"
                      disabled={busy}
                      press={() =>
                        run(async () => {
                          await disconnect();
                          setData(null);
                          setKey("");
                          setWrite(false);
                          setActivity(false);
                          setActive(null);
                          setMessages([]);
                          setPhoto(undefined);
                          setMessage("");
                          setProposal(undefined);
                          setNotice("");
                          setEvents([]);
                          setSource("All");
                          setPanel(null);
                        })
                      }
                    />
                  </>
                )}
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
                      m.role === "user" && { backgroundColor: "#d9eee1" },
                    ]}
                  >
                    {m.content}
                  </Text>
                ))}
                {proposal && (
                  <Button
                    text={
                      "Review · " +
                      proposal.calories +
                      " kcal · " +
                      proposal.protein +
                      " g"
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
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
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
    backgroundColor: "#e6ece4",
  },
  card: { borderRadius: 28, padding: 23, gap: 18 },
  track: { borderRadius: 6, height: 9, backgroundColor: "#ffffff25" },
  box: { backgroundColor: "white", padding: 17, borderRadius: 20, gap: 15 },
  line: { borderTopWidth: 1, borderColor: "#e9ede8", paddingTop: 15 },
  btn: {
    backgroundColor: green,
    padding: 16,
    borderRadius: 18,
    alignItems: "center",
  },
  input: {
    backgroundColor: "white",
    borderRadius: 14,
    fontSize: 17,
    padding: 16,
    color: ink,
    borderWidth: 1,
    borderColor: "#dce4de",
  },
  warn: {
    color: "#8e431c",
    backgroundColor: "#fff0dd",
    padding: 12,
    borderRadius: 14,
  },
});
