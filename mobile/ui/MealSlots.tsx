import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type MealSlot, native, alertsEnabled } from "../diary";
import { useTheme } from "./Theme";
import { Button, Field, Toggle } from "./Controls";

export function SlotPicker({
  slots,
  value,
  change,
  locked = false,
}: {
  slots: MealSlot[];
  value: string | null;
  locked?: boolean;
  change: (id: string | null) => void;
}) {
  const { s, green, soft, ink } = useTheme();
  if (!slots.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.small}>Meal slot · optional</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {[{ id: null, name: "No slot" }, ...slots].map(({ id, name }) => {
          const selected = id === value;
          return (
            <Pressable
              key={id ?? "none"}
              accessibilityLabel={name}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              aria-checked={selected}
              disabled={locked}
              onPress={() => change(id)}
              style={{
                minHeight: 44,
                maxWidth: "100%",
                borderRadius: 16,
                justifyContent: "center",
                paddingHorizontal: 13,
                paddingVertical: 8,
                backgroundColor: selected ? green : soft,
              }}
            >
              <Text style={[s.bold, { color: selected ? "white" : ink }]}>
                {selected ? "✓ " : ""}
                {name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function SlotReminders({
  slots,
  add,
}: {
  slots: MealSlot[];
  add: (id: string) => void;
}) {
  const { s } = useTheme();
  return (
    <>
      {slots
        .filter((slot) => slot.missing)
        .map((slot) => (
          <Pressable
            key={slot.id}
            accessibilityRole="button"
            onPress={() => add(slot.id)}
            style={[s.box, { gap: 5 }]}
          >
            <Text style={s.bold}>You haven’t logged {slot.name} yet.</Text>
            <Text style={s.small}>Add a meal · usually around {slot.time}</Text>
          </Pressable>
        ))}
    </>
  );
}

type Props = {
  slots: MealSlot[];
  zone: string;
  pushAvailable: boolean;
  busy: boolean;
  save: (action: string, body: object) => Promise<void>;
  toggle: (value: boolean) => Promise<void>;
};
export function MealSlots({
  slots,
  zone,
  busy,
  save,
  toggle,
  pushAvailable,
}: Props) {
  const { s } = useTheme();
  const [draft, setDraft] = useState<Partial<MealSlot> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [alerts, setAlerts] = useState(false);
  React.useEffect(() => {
    void alertsEnabled().then(setAlerts);
  }, []);
  const [pending, setPending] = useState(false);
  const change = async (value: boolean) => {
    setPending(true);
    try {
      await toggle(value);
      setAlerts(await alertsEnabled());
    } finally {
      setPending(false);
    }
  };
  if (!draft)
    return (
      <>
        <Text style={s.body}>
          Each slot can hold several entries. Leave a meal unassigned any time.
          Times follow {zone.replaceAll("_", " ")}.
        </Text>
        {slots.map((slot) => (
          <Pressable
            key={slot.id}
            style={[s.box, { gap: 5 }]}
            accessibilityRole="button"
            accessibilityLabel={"Edit " + slot.name}
            onPress={() => {
              setConfirm(false);
              setDraft(slot);
            }}
          >
            <Text style={s.bold}>
              {slot.name} · {slot.time}
            </Text>
            <Text style={s.small}>
              {slot.count} logged today ·{" "}
              {slot.remind ? "Remind at " + slot.remindAt : "Reminders off"}
            </Text>
          </Pressable>
        ))}
        {slots.length < 12 && (
          <Button
            text="Add meal slot"
            press={() => {
              setConfirm(false);
              setDraft({ name: "", time: "12:00", remind: false });
            }}
          />
        )}
        {native?.slotAlertsEnabled && (
          <>
            <Toggle
              text="Notify on this iPhone"
              value={alerts}
              change={(value) => {
                if (!pending && !busy) void change(value);
              }}
            />
            <Text style={s.small}>
              Notifications show the slot name.{" "}
              {pushAvailable
                ? "Push checks your diary before sending."
                : "Local alerts use the last sync and may miss changes logged elsewhere. Open Today every few days to refresh."}
            </Text>
          </>
        )}
      </>
    );
  const name = draft.name?.trim() ?? "",
    time = draft.time ?? "";
  const duplicate = slots.some(
    (slot) =>
      slot.id !== draft.id && slot.name.toLowerCase() === name.toLowerCase(),
  );
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const override = draft.customTime ? (draft.remindAt ?? "") : "";
  const validReminder = !override || /^([01]\d|2[0-3]):[0-5]\d$/.test(override);
  const commit = async (remove = false) => {
    const body = { id: draft.id, revision: draft.revision };
    await save(
      remove ? "remove_slot" : "save_slot",
      remove
        ? body
        : {
            ...body,
            name,
            time,
            remind: !!draft.remind,
            remindAt: override || null,
          },
    );
  };
  return (
    <>
      <Field
        label="Slot name"
        value={draft.name ?? ""}
        set={(name) => setDraft({ ...draft, name })}
      />
      {duplicate && <Text style={s.warn}>Choose a different slot name.</Text>}
      {name.length > 40 && (
        <Text style={s.warn}>Use at most 40 characters.</Text>
      )}
      <Field
        label="Usual time · 24h"
        value={time}
        set={(time) => setDraft({ ...draft, time })}
      />
      {!validTime && <Text style={s.small}>Enter a time like 12:30.</Text>}
      <Toggle
        text="Remind if empty"
        value={!!draft.remind}
        change={(remind) => setDraft({ ...draft, remind })}
      />
      {!!draft.remind && (
        <>
          <Field
            label="Reminder time · optional"
            value={override}
            set={(remindAt) =>
              setDraft({ ...draft, customTime: true, remindAt })
            }
          />
          <Text style={s.small}>
            {validReminder
              ? "Leave blank for 30 minutes after the usual time, by 23:59. Only assigned meals count."
              : "Enter a time like 13:00."}
          </Text>
        </>
      )}
      <Button
        text="Save slot"
        disabled={
          busy ||
          !name ||
          name.length > 40 ||
          duplicate ||
          !validTime ||
          !validReminder
        }
        press={() => void commit()}
      />
      <Button
        muted
        text="Back to slots"
        disabled={busy}
        press={() => setDraft(null)}
      />
      {draft.id && (
        <>
          {confirm && (
            <Text style={s.warn}>
              Meals stay in the diary and lose this slot.
            </Text>
          )}
          <Button
            muted
            text={confirm ? "Confirm removal" : "Remove slot"}
            disabled={busy}
            press={() => (confirm ? void commit(true) : setConfirm(true))}
          />
        </>
      )}
    </>
  );
}
