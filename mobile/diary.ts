import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as Crypto from "expo-crypto";
import * as Secure from "expo-secure-store";
import Storage from "@react-native-async-storage/async-storage";

export type Food = {
  description: string;
  serving: string;
  calories: number;
  protein: number;
  estimated: boolean;
};
export type Entry = Food & { id: string; revision: number; eaten: string };
export type Today = {
  day: string;
  zone: string;
  asOf: string;
  goals: {
    calories: number;
    protein: number;
    wake?: string;
    sleep?: string;
  } | null;
  calories: number;
  protein: number;
  entries: Entry[];
  saved: (Food & { name: string })[];
  pantry?: (Food & { name: string; available: boolean })[];
  suggestions?: {
    names: string[];
    calories: number;
    protein: number;
    estimated: boolean;
    after: { calories: number; protein: number } | null;
  }[];
  frequent: Food[];
  chatEnabled: boolean;
};
export type Message = { role: "user" | "assistant"; content: string };
export const native = requireOptionalNativeModule<{
  authorize: (write: boolean) => Promise<void>;
  activity: (zone: string) => Promise<number | null>;
  snapshot: (json: string, url: string, token: string) => Promise<void>;
  exportMeal: (
    id: string,
    eaten: string,
    cal: number,
    protein: number,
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
  try {
    const response = await fetch(endpoint + "/v1/" + route, {
      headers: {
        Authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || "Refresh to check your diary.");
    return data;
  } finally {
    clearTimeout(timeout);
  }
}
export async function cache(d: Today, key: string) {
  const { day, zone, asOf, goals, calories, protein } = d;
  await Storage.setItem("today", JSON.stringify(d));
  const token = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    "widget:" + key,
  );
  await native?.snapshot(
    JSON.stringify({ day, zone, asOf, goals, calories, protein }),
    endpoint,
    token,
  );
}
export async function disconnect() {
  if (!preview) await Secure.deleteItemAsync("today-key");
  await Storage.multiRemove(["today", "activity", "export", "cursor"]);
  await native?.snapshot("", "", "");
}
export async function sync(key: string) {
  if (!native) return;
  let cursor = Number((await Storage.getItem("cursor")) || 0);
  for (;;) {
    const changes = await api<(Entry & { seq: number; deleted: number })[]>(
      key,
      "changes?after=" + cursor,
    );
    for (const m of changes) {
      await native.exportMeal(
        m.id,
        m.eaten,
        m.calories,
        m.protein,
        m.revision,
        !!m.deleted,
      );
      cursor = m.seq;
      await Storage.setItem("cursor", String(cursor));
    }
    if (changes.length < 100) return;
  }
}
