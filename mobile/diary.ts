import { ResponseError, uploadOutcomes, type Outcome } from "./outcomes";
import {
  catalog,
  keys,
  type Nutrient,
  type Direction,
  type Target,
  type Values,
} from "./nutrients";
import { exportChanges } from "./health";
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
  calories: number;
  protein: number;
  slots?: MealSlot[];
  entries: Entry[];
  saved: (Food & { name: string })[];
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
};
export type Message = { role: "user" | "assistant"; content: string };
export type EventRow = {
  source: string;
  operation: string;
  at: number;
  status: number;
  duration: number;
  id: string;
};

const pending = new Map<string, Outcome>();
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
    const queued = [...pending.values()];
    const device = (await native?.outcomes()) ?? [];
    const events = [...queued, ...device.filter((e) => e.at <= through)];
    await uploadOutcomes(events, (events) =>
      api(key, "diagnostics", { events }),
    );
    if (device.length) await native?.acknowledge(through);
    for (const item of queued)
      if (pending.get(item.source + item.operation) === item)
        pending.delete(item.source + item.operation);
  })()
    .catch(() => {})
    .finally(() => {
      uploading = undefined;
    });
  return uploading;
}
export const native = requireOptionalNativeModule<{
  voiceEstimates: () => boolean;
  setVoiceEstimates: (enabled: boolean) => void;
  registerPush: () => Promise<string>;
  slotAlertsEnabled: () => boolean;
  enableSlotAlerts: (value: boolean) => Promise<boolean>;
  syncSlotAlerts: (json: string) => Promise<void>;
  setTheme: (name: string) => Promise<void>;
  outcomes: () => Promise<Outcome[]>;
  acknowledge: (through: number) => Promise<void>;
  authorize: (write: boolean, types: string[]) => Promise<void>;
  activity: (zone: string) => Promise<number | null>;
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
    id: string,
    eaten: string,
    cal: number,
    nutrients: Values,
    rev: number,
    del: boolean,
  ) => Promise<void>;
}>("TodayNative");
export const preview = Platform.OS === "web";
export const endpoint = preview
  ? "http://127.0.0.1:4187"
  : (process.env.EXPO_PUBLIC_SERVER || "").replace(/\/$/, "");
export function day(zone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export const secret = preview
  ? { read: async () => "demo", save: async (_key: string) => {} }
  : {
      read: () => Secure.getItemAsync("today-key"),
      save: (key: string) =>
        Secure.setItemAsync("today-key", key, {
          keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
    };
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
    route === "chat" ? 45000 : 12000,
  );
  let connected = false;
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
    const data = await response.json();
    connected = true;
    if (!response.ok)
      throw new ResponseError(
        response.status,
        (data.error || "Refresh to check your diary.") +
          (response.headers.get("X-Today-Request-Id")
            ? " · Ref " +
              response.headers.get("X-Today-Request-Id")!.slice(0, 8)
            : ""),
      );
    return data;
  } catch (e) {
    if (!connected && route !== "diagnostics")
      failure("app", "network", controller.signal.aborted ? 408 : 503);
    throw e;
  } finally {
    clearTimeout(timeout);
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
    const food = (v: Food) =>
      amounts(v) &&
      validMap(v.nutrients) &&
      text(v.description) &&
      text(v.serving) &&
      typeof v.estimated === "boolean";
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
          !clock(d.goals.sleep)))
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
      !d.saved.every(named) ||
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
    await Storage.setItem(installationKey, id);
    await native.enableSlotAlerts(false);
    await api(key, "push", { installation: id, token });
    registered = id;
    return;
  }
  if (!(await native.enableSlotAlerts(true)))
    throw Error("Allow Today notifications in iOS Settings.");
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
export async function cache(d: Today, key: string) {
  const { day, zone, asOf, goals, calories, protein, targets } = d;
  await Storage.setItem("today", JSON.stringify(d));
  const token = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    "widget:" + key,
  );
  await native?.snapshot(
    JSON.stringify({ day, zone, asOf, goals, calories, protein, targets }),
    endpoint,
    token,
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      "targets:" + key,
    ),
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      "voice-log:" + key,
    ),
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      "voice-favorite:" + key,
    ),
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      JSON.stringify(d.saved.map((f) => f.name)),
    ),
  );
}
export async function disconnect() {
  if (native) await setAlerts((await secret.read()) ?? "", null, false);
  pending.clear();
  await native?.acknowledge(Date.now()).catch(() => {});
  if (!preview) await Secure.deleteItemAsync("today-key");
  await Storage.multiRemove(["today", "activity", "export", "cursor"]);
  await native?.snapshot("", "", "", "", "", "", "");
}
export async function sync(key: string) {
  const bridge = native;
  if (!bridge) return 0;
  return exportChanges(
    await Storage.getItem("cursor"),
    (after) =>
      api<(Entry & { seq: number; deleted: number })[]>(
        key,
        "changes?after=" + after,
      ),
    (m) =>
      bridge.exportMeal(
        m.id,
        m.eaten,
        m.calories,
        m.nutrients ?? { protein: m.protein },
        m.revision,
        !!m.deleted,
      ),
    (json) => Storage.setItem("cursor", json),
  );
}
