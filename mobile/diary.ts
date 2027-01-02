import {
  ResponseError,
  uploadOutcomes,
  type Report,
  queueReport,
} from "./outcomes";
import {
  catalog,
  keys,
  round,
  type Nutrient,
  type Direction,
  type Target,
  type Values,
} from "./nutrients";
import {
  asShown,
  widgetHeader,
  levels,
  share,
  type Activity,
  type Reading,
} from "./activity";
import { describes, units, type Portion } from "./portion";
import { exportChanges, exportsInTurn } from "./health";
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as Crypto from "expo-crypto";
import * as Secure from "expo-secure-store";
import Storage from "@react-native-async-storage/async-storage";

export type Food = {
  nutrients?: Values;
  description: string;
  serving: string;
  calories: number;
  protein: number;
  estimated: boolean;
  // Left out when only the text is known.
  portion?: Portion;
};
export type MealSlot = {
  id: string;
  name: string;
  time: string;
  revision: number;
  count: number;
  remind: boolean;
  remindAt: string;
  customTime: boolean;
  missing: boolean;
};
// Several foods saved under one name. The outer portion is their total.
export type Regular = Food & {
  name: string;
  items?: Omit<Food, "protein" | "portion">[];
  slotId?: string | null;
};
export type Entry = Food & {
  slotId?: string | null;
  id: string;
  revision: number;
  eaten: string;
};
export type Today = {
  day: string;
  zone: string;
  asOf: string;
  targets?: Target[];
  goals: {
    calorieDirection?: Direction;
    calories: number;
    protein: number;
    wake?: string;
    sleep?: string;
  } | null;
  // null when off. `goals` always holds the base.
  activity?: Activity | null;
  calories: number;
  protein: number;
  slots?: MealSlot[];
  entries: Entry[];
  // After logging: the meal's entries that are on this day.
  logged?: Entry[];
  saved: Regular[];
  pantry?: (Food & { name: string; available: boolean })[];
  suggestions?: {
    names: string[];
    nutrients?: Values;
    risks?: Nutrient[];
    calories: number;
    protein: number;
    estimated: boolean;
    after: { calories: number; protein: number } | null;
  }[];
  frequent: Food[];
  chatEnabled: boolean;
  pushAvailable?: boolean;
  // The server takes structured portions. One from before them refuses the field.
  portions?: boolean;
};
export type Message = { role: "user" | "assistant"; content: string };
export type EventRow = {
  source: string;
  operation: string;
  at: number;
  status: number;
  duration: number;
  clientAt?: number | null;
  clientMs?: number | null;
  clientResult?: string | null;
  id: string;
};

const pending = new Map<string, Report>();
export function failure(source: string, operation: string, status = 503) {
  pending.set(source + operation, {
    source,
    operation,
    status,
    at: Date.now(),
  });
}
let uploading: Promise<void> | undefined;
export function flush(key: string) {
  if (uploading) return uploading;
  uploading = (async () => {
    const through = Date.now();
    const queued = [...pending.entries()];
    const device = (await native?.outcomes()) ?? [];
    const events = [
      ...queued.map(([, item]) => item),
      ...device.filter((e) => e.at <= through),
    ];
    await uploadOutcomes(events, (events) =>
      api(key, "diagnostics", { events }),
    );
    if (device.length) await native?.acknowledge(through);
    for (const [id, item] of queued)
      if (pending.get(id) === item) pending.delete(id);
  })()
    .catch(() => {})
    .finally(() => {
      uploading = undefined;
    });
  return uploading;
}
export const native = requireOptionalNativeModule<{
  voiceEstimates: () => boolean;
  zone: () => string;
  setVoiceEstimates: (enabled: boolean) => void;
  registerPush: () => Promise<string>;
  unregisterPush: () => Promise<void>;
  slotAlertsEnabled: () => boolean;
  enableSlotAlerts: (value: boolean) => Promise<boolean>;
  syncSlotAlerts: (json: string) => Promise<void>;
  setTheme: (name: string) => Promise<void>;
  outcomes: () => Promise<Report[]>;
  acknowledge: (through: number) => Promise<void>;
  authorize: (
    write: boolean,
    types: string[],
    workouts: boolean,
  ) => Promise<void>;
  activity: (zone: string) => Promise<Reading | null>;
  // Sends the totals about hourly while the app is closed. No zone stops it. Returns the
  // day of the last totals sent that way or passed in here.
  countHourly: (
    zone: string | null,
    id: string,
    share: Reading,
    day: string | null,
    sent: Reading | null,
  ) => string;
  snapshot: (
    json: string,
    url: string,
    token: string,
    targetsToken: string,
    logToken: string,
    favoriteToken: string,
    favoritesFingerprint: string,
  ) => Promise<void>;
  exportMeal: (
    sync: string,
    eaten: string,
    cal: number,
    nutrients: Values,
    rev: number,
    del: boolean,
  ) => Promise<void>;
  // Has "export" sent while the app is closed. Answer it with exported().
  exportWhileClosed: (on: boolean) => void;
  exported: (run: number, ended: boolean) => Promise<void>;
  addListener: (
    event: "export",
    ask: (asked: { run: number }) => void,
  ) => { remove: () => void };
}>("TodayNative");
export const preview = Platform.OS === "web";
// Android is a local demo only. adb reverse connects the emulator to the Mac.
export const androidDemo = Platform.OS === "android";
export const endpoint = androidDemo
  ? "http://127.0.0.1:4190"
  : preview
    ? "http://127.0.0.1:4187"
    : (process.env.EXPO_PUBLIC_SERVER || "").replace(/\/$/, "");
export function day(zone: string, at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}
// A simulator build, the web preview and Android can point at the loopback demo server.
export const demo = preview || /^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint);
// Everything that can open this diary. The server never sends the keys themselves.
export type Access = {
  id: string;
  kind: "session" | "mcp" | "connection";
  name: string;
  write: boolean;
  createdAt: number;
  usedAt: number;
  expiresAt: number | null;
  current: boolean;
};
export type Profile = {
  firstName: string | null;
  lastName: string | null;
  zone: string;
  access: Access[];
};
// Issued together by the server at sign-in, and revoked together at sign-out.
export type Session = {
  created?: boolean;
  token: string;
  widget: string;
  targets: string;
  log: string;
  favorite: string;
  // Apple's id for this person, to notice if they withdraw access.
  apple?: string;
};
function parsed<T>(raw: string | null): T | null {
  try {
    return JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
}
const locked = { keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let previewSession: Session | null = {
  token: "demo",
  widget: "demo",
  targets: "demo",
  log: "demo",
  favorite: "demo",
};
export const secret = {
  async read(): Promise<Session | null> {
    if (preview) return previewSession;
    // Throws while the phone is locked, which must not look like being signed out.
    const s = parsed<Session>(await Secure.getItemAsync("today-session"));
    return s?.token && s.widget && s.targets && s.log && s.favorite ? s : null;
  },
  async save(session: Session) {
    if (preview) previewSession = session;
    else
      await Secure.setItemAsync(
        "today-session",
        JSON.stringify(session),
        locked,
      );
  },
  async clear() {
    previewSession = null;
    if (!preview)
      // today-key held the owner key before accounts existed.
      for (const item of ["today-session", "today-mcp-keys", "today-key"])
        await Secure.deleteItemAsync(item);
    // Deleting reports no failure, so look.
    if (!preview && (await Secure.getItemAsync("today-session")))
      throw Error("Session not cleared");
  },
};
// MCP keys the person chose to keep. The server can't show them again.
export const savedKeys = {
  async read(): Promise<Record<string, string>> {
    if (preview) return {};
    return parsed(await Secure.getItemAsync("today-mcp-keys")) ?? {};
  },
  async change(id: string, key?: string) {
    const all = await savedKeys.read();
    if (key) all[id] = key;
    else delete all[id];
    await Secure.setItemAsync("today-mcp-keys", JSON.stringify(all), locked);
  },
};
export class SignedOut extends Error {}
export async function api<T = Today>(
  key: string,
  route = "today",
  body?: unknown,
): Promise<T> {
  if (
    !/^https:\/\//.test(endpoint) &&
    !/^http:\/\/(localhost|127\.0\.0\.1):/.test(endpoint)
  )
    throw Error("Set EXPO_PUBLIC_SERVER before connecting.");
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    // Sign-in waits for Apple twice on the server.
    route === "chat" ? 45000 : route === "session" ? 30000 : 12000,
  );
  let connected = false;
  const measure = ![
    "session",
    "diagnostics",
    "sign_out",
    "delete_account",
  ].includes(route);
  const started = performance.now();
  let ref: string | null = null;
  let result = "decode_error";
  try {
    const response = await fetch(endpoint + "/v1/" + route, {
      headers: {
        "X-Today-Source": "app",
        "X-Today-Targets": "1",
        Authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (measure && !(route.split("?")[0] === "changes" && response.ok))
      ref = response.headers.get("X-Today-Request-Id");
    result = "network_error";
    const raw = await response.text();
    result = "decode_error";
    const data = JSON.parse(raw);
    result = response.ok ? "decoded" : "http_error";
    connected = true;
    if (response.status === 401 && data.code === "signed_out")
      throw new SignedOut("You’ve been signed out. Sign in again.");
    if (!response.ok)
      throw new ResponseError(
        response.status,
        (data.error || "Refresh to check your diary.") +
          (response.headers.get("X-Today-Request-Id")
            ? " · Ref " +
              response.headers.get("X-Today-Request-Id")!.slice(0, 8)
            : ""),
        data.code,
      );
    return data;
  } catch (e) {
    if (!connected && controller.signal.aborted) result = "timeout";
    if (!connected && route !== "diagnostics")
      failure("app", "network", controller.signal.aborted ? 408 : 503);
    if (!connected && controller.signal.aborted)
      throw Error("That took too long. Check your connection and try again.");
    throw e;
  } finally {
    clearTimeout(timeout);
    if (
      ref &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
        ref,
      )
    ) {
      queueReport(pending, ref, {
        source: "app",
        requestId: ref,
        result,
        at: Date.now(),
        ms: Math.min(
          120000,
          Math.max(0, Math.round(performance.now() - started)),
        ),
      });
    }
  }
}
// Treat an interrupted or older cache write as a miss. Always try the live diary.
export function cachedToday(raw: string | null): Today | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
    const date = (v: unknown) =>
      typeof v === "string" && Number.isFinite(Date.parse(v));
    const amounts = (v: { calories: number; protein: number }) =>
      v && Number.isFinite(v.calories) && Number.isFinite(v.protein);
    const validMap = (v?: Values) =>
      v === undefined ||
      (!!v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([k, n]) => Object.hasOwn(catalog, k) && Number.isFinite(n) && n >= 0,
        ));
    const validTarget = (t: Target) =>
      t &&
      keys.includes(t.key) &&
      typeof t.pinned === "boolean" &&
      ["min", "max"].includes(t.direction) &&
      Number.isFinite(t.amount) &&
      t.amount > 0 &&
      Number.isFinite(t.total) &&
      t.total >= 0 &&
      Number.isInteger(t.unknown) &&
      t.unknown >= 0 &&
      Number.isFinite(t.remaining) &&
      (t.pace === null || Number.isFinite(t.pace)) &&
      [
        "met",
        "on pace",
        "behind",
        "over",
        "nearing",
        "within",
        "incomplete",
      ].includes(t.status);
    if (
      d?.targets !== undefined &&
      (!Array.isArray(d.targets) ||
        !d.targets.every(validTarget) ||
        new Set(d.targets.map((t: Target) => t.key)).size !== d.targets.length)
    )
      return null;
    // The same limits as the Worker, or the editor couldn't save the food.
    const exact = (n: unknown) =>
      Number.isFinite(n) &&
      (n as number) >= 0 &&
      (n as number) <= 1000000 &&
      round(n as number) === n;
    const validPortion = ({ portion: p, ...v }: Omit<Food, "protein">) =>
      p === undefined ||
      (!!p &&
        exact(p.amount) &&
        p.amount > 0 &&
        units.includes(p.unit) &&
        !!p.reference &&
        exact(p.reference.amount) &&
        p.reference.amount > 0 &&
        Number.isInteger(p.reference.calories) &&
        p.reference.calories >= 0 &&
        p.reference.calories <= 50000 &&
        !!p.reference.nutrients &&
        validMap(p.reference.nutrients) &&
        Object.values(p.reference.nutrients).every(exact) &&
        // The editor shows and saves what the reference says.
        describes(p, { ...v, nutrients: v.nutrients ?? {} }));
    const item = (v: Omit<Food, "protein">) =>
      v &&
      Number.isFinite(v.calories) &&
      validMap(v.nutrients) &&
      validPortion(v) &&
      text(v.description) &&
      text(v.serving) &&
      typeof v.estimated === "boolean";
    const food = (v: Food) => item(v) && Number.isFinite(v.protein);
    const named = (v: Food & { name: string }) => food(v) && text(v.name);
    const clock = (v: unknown) =>
      v === undefined ||
      (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v));
    if (
      !d ||
      !text(d.zone) ||
      d.day !== day(d.zone) ||
      !date(d.asOf) ||
      !amounts(d) ||
      (d.chatEnabled !== undefined && typeof d.chatEnabled !== "boolean") ||
      (d.goals !== null &&
        (!amounts(d.goals) ||
          d.goals.calories <= 0 ||
          d.goals.protein < 0 ||
          (d.goals.calorieDirection !== undefined &&
            !["min", "max"].includes(d.goals.calorieDirection)) ||
          !clock(d.goals.wake) ||
          !clock(d.goals.sleep))) ||
      (d.activity != null &&
        (!d.goals ||
          typeof d.activity.id !== "string" ||
          !levels.includes(d.activity.level) ||
          (d.activity.calories !== null &&
            !(
              Number.isFinite(d.activity.calories) && d.activity.calories >= 0
            )) ||
          d.activity.goal !== d.goals.calories + (d.activity.calories ?? 0)))
    )
      return null;
    if (
      ![
        d.entries,
        d.saved,
        d.frequent,
        d.pantry ?? [],
        d.suggestions ?? [],
      ].every(Array.isArray)
    )
      return null;
    if (
      !d.entries.every(
        (e: Entry) =>
          food(e) &&
          text(e.id) &&
          (e.slotId == null || text(e.slotId)) &&
          Number.isSafeInteger(e.revision) &&
          e.revision > 0 &&
          date(e.eaten),
      ) ||
      !d.saved.every(
        (f: Regular) =>
          named(f) &&
          (f.slotId == null || text(f.slotId)) &&
          (f.items === undefined ||
            (Array.isArray(f.items) &&
              f.items.length > 0 &&
              f.items.every(item))),
      ) ||
      !d.frequent.every(food) ||
      d.pantry?.some(
        (f: NonNullable<Today["pantry"]>[number]) =>
          !named(f) || typeof f.available !== "boolean",
      ) ||
      d.suggestions?.some(
        (idea: NonNullable<Today["suggestions"]>[number]) =>
          !amounts(idea) ||
          !validMap(idea.nutrients) ||
          (idea.risks !== undefined &&
            (!Array.isArray(idea.risks) ||
              !idea.risks.every((k) => keys.includes(k)))) ||
          typeof idea.estimated !== "boolean" ||
          (idea.after !== null && !amounts(idea.after)) ||
          !Array.isArray(idea.names) ||
          !idea.names.length ||
          !idea.names.every((n) =>
            d.pantry?.some((f: { name: string }) => f.name === n),
          ),
      )
    )
      return null;
    if (
      d.slots !== undefined &&
      (!Array.isArray(d.slots) ||
        !d.slots.every(
          (x: MealSlot) =>
            x &&
            text(x.id) &&
            text(x.name) &&
            text(x.time) &&
            clock(x.time) &&
            text(x.remindAt) &&
            clock(x.remindAt) &&
            Number.isSafeInteger(x.count) &&
            Number.isSafeInteger(x.revision) &&
            typeof x.customTime === "boolean" &&
            typeof x.missing === "boolean" &&
            typeof x.remind === "boolean",
        ))
    )
      return null;
    return d;
  } catch {
    return null;
  }
}
// Persist only the installation ID. APNs refreshes device tokens on launch.
const installationKey = "today.pushInstallation";
let registered: string | undefined;
export async function alertsEnabled() {
  return !!(
    native?.slotAlertsEnabled?.() || (await Storage.getItem(installationKey))
  );
}
export async function setAlerts(
  key: string,
  d: Today | null,
  enabled: boolean,
) {
  if (!native) return;
  const installation = await Storage.getItem(installationKey);
  if (!enabled) {
    if (installation) {
      await api(key, "push", { installation, token: null });
      await Storage.removeItem(installationKey);
      registered = undefined;
    }
    await native.enableSlotAlerts(false);
    return;
  }
  if (!d) throw Error("Refresh today before enabling reminders.");
  if (d.pushAvailable === true) {
    const token = await native.registerPush();
    if (!token)
      throw Error(
        "Could not register with Apple. Check notifications and the Push Notifications capability.",
      );
    const id = installation ?? Crypto.randomUUID().toLowerCase();
    try {
      await Storage.setItem(installationKey, id);
      await native.enableSlotAlerts(false);
      await api(key, "push", { installation: id, token });
    } catch (error) {
      await native.unregisterPush();
      if (!installation) await Storage.removeItem(installationKey);
      throw error;
    }
    registered = id;
    return;
  }
  if (!(await native.enableSlotAlerts(true)))
    throw Error("Allow nackly notifications in iOS Settings.");
  await scheduleSlots(d, key);
}
export async function scheduleSlots(d: Today, key: string) {
  if (!native) return;
  const installation = await Storage.getItem(installationKey);
  if (installation) {
    if (!d.pushAvailable) throw Error("Push delivery unavailable");
    if (registered !== installation) await setAlerts(key, d, true);
    return;
  }
  if (!native.slotAlertsEnabled?.()) return;
  const { day, zone, slots = [] } = d;
  await native.syncSlotAlerts(JSON.stringify({ day, zone, slots }));
}
export async function cache(d: Today) {
  // The phone may have locked while the request was in flight. Try next time.
  const session = await secret.read().catch(() => null);
  if (!session) return;
  await Storage.setItem("today", JSON.stringify(d));
  await native?.snapshot(
    JSON.stringify({
      ...asShown({ ...d, targets: d.targets }),
      ...widgetHeader(d.entries, d.slots),
    }),
    endpoint,
    session.widget,
    session.targets,
    session.log,
    session.favorite,
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      JSON.stringify(d.saved.map((f) => f.name)),
    ),
  );
}
// Clears everything about the current person from this phone. The Health cursor
// goes too: the next person has a different change feed.
// Every step runs even if another fails. Throws if the session or saved diary is
// still here. Returns whether the widget, Watch and Siri were cleared too.
export async function forgetDevice() {
  pending.clear();
  turns.stop();
  registered = undefined;
  const [session, diary, widget] = await Promise.allSettled([
    secret.clear(),
    Storage.multiRemove([
      "today",
      "activity",
      "counting",
      "zone",
      "export",
      "cursor",
      installationKey,
    ]),
    native?.snapshot("", "", "", "", "", "", ""),
    native?.enableSlotAlerts(false),
    native?.exportWhileClosed(false),
    native?.countHourly(null, "", share.standard, null, null),
    // The server can't be told when signing out offline, so refuse alerts here.
    native?.unregisterPush(),
    native?.acknowledge(Date.now()),
  ]);
  if (session.status === "rejected" || diary.status === "rejected")
    throw Error(
      "Couldn’t clear the last diary from this iPhone. Restart the app and try again.",
    );
  return widget.status === "fulfilled";
}
// iOS keeps Keychain items after an app is deleted. On the first launch of a new
// install, clear them so the phone's next owner doesn't open someone's diary.
export async function restore(): Promise<Session | null> {
  const session = await secret.read().catch(() => {
    throw Error("Unlock your iPhone, then open nackly again.");
  });
  if (preview || (await Storage.getItem("installed"))) return session;
  await forgetDevice();
  await Storage.setItem("installed", "1");
  return null;
}
export const deviceZone = () =>
  native?.zone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
// The diary follows the iPhone's time zone. Each phone sends its zone only when it
// changes or someone signs in, so two phones in different places don't switch the diary
// back and forth. Returns whether the diary changed.
export async function followZone(token: string, stored: string) {
  const zone = deviceZone();
  if (!zone || zone === (await Storage.getItem("zone"))) return false;
  if (zone !== stored) {
    // If the answer is lost, the next refresh compares the zones again.
    await Storage.removeItem("zone");
    await api<Profile>(token, "profile", { zone });
  }
  await Storage.setItem("zone", zone);
  return zone !== stored;
}
const turns = exportsInTurn();
// Once the choice is saved, so that no other run can start.
export const stopExports = turns.stop;
export async function sync(key: string, still = turns.guard(), brief = false) {
  const bridge = native;
  if (!bridge) return 0;
  return turns.run(async () =>
    exportChanges(
      await Storage.getItem("cursor"),
      (after) =>
        api<(Entry & { seq: number; deleted: number; sync: string })[]>(
          key,
          "changes?after=" + after,
        ),
      (m) =>
        bridge.exportMeal(
          m.sync,
          m.eaten,
          m.calories,
          m.nutrients ?? { protein: m.protein },
          m.revision,
          !!m.deleted,
        ),
      (json) => Storage.setItem("cursor", json),
      still,
      brief,
    ),
  );
}
// The first export can be long, so it waits for the open app. Reading the session throws
// while the phone is locked, and the next update tries again.
async function exportClosed() {
  const still = turns.guard();
  if ((await Storage.getItem("export")) !== "1") return;
  if (!(await Storage.getItem("cursor"))) return;
  const session = await secret.read();
  if (session) await sync(session.token, still, true);
}
export function exportWhenAsked() {
  const asked = native?.addListener("export", ({ run }) => {
    void exportClosed().then(
      () => native?.exported(run, true),
      () => native?.exported(run, false),
    );
  });
  return () => asked?.remove();
}
