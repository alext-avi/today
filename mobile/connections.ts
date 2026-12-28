import { requireOptionalNativeModule } from "expo-modules-core";
import { unknown, type Connections } from "./welcome";

const native = requireOptionalNativeModule<{
  watch: () => Promise<Connections["watch"]>;
  widgets: () => Promise<number | null>;
  healthExport: () => Promise<Connections["healthExport"]>;
  copy: (text: string) => Promise<void>;
}>("TodayConnections");

// Each check stands alone, so one failure doesn't hide the others.
export async function readConnections(): Promise<Connections> {
  if (!native) return unknown;
  const [watch, widgets, healthExport] = await Promise.all([
    native.watch().catch(() => null),
    native.widgets().catch(() => null),
    native.healthExport().catch(() => null),
  ]);
  return { watch, widgets, healthExport };
}

// async, so a missing clipboard rejects like any other failure.
export const copy = async (text: string) =>
  native ? native.copy(text) : navigator.clipboard.writeText(text);
