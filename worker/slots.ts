import { z } from "zod";
export const slotId = z.string().regex(/^[a-z0-9-]{1,64}$/);
export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const revision = z.int().positive();
export const saveSlot = z
  .object({
    id: slotId.optional(),
    revision: revision.optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[^\x00-\x1f\x7f]+$/),
    time: clockTime,
    remind: z.boolean(),
    remindAt: clockTime.nullish(),
  })
  .strict();
export const removeSlot = z.object({ id: slotId, revision }).strict();
type Slot = z.infer<typeof saveSlot>;
export async function save(db: D1Database, user: string, slot: Slot) {
  const { id, revision, name, time, remind } = slot;
  if ((id === undefined) !== (revision === undefined)) return false;
  const statement = id
    ? db
        .prepare(
          "UPDATE OR IGNORE slots SET name=?,time=?,remind=?,remind_at=CASE WHEN ? THEN ? ELSE remind_at END,revision=revision+1 WHERE user_id=? AND id=? AND revision=?",
        )
        .bind(
          name,
          time,
          +remind,
          +(slot.remindAt !== undefined),
          slot.remindAt ?? null,
          user,
          id,
          revision,
        )
    : db
        .prepare(
          "INSERT OR IGNORE INTO slots(user_id,name,time,remind,remind_at,id) SELECT ?1,?2,?3,?4,?5,?6 WHERE (SELECT count(*) FROM slots WHERE user_id=?1)<12",
        )
        .bind(
          user,
          name,
          time,
          +remind,
          slot.remindAt ?? null,
          crypto.randomUUID(),
        );
  return (await statement.run()).meta.changes > 0;
}
export function reminderTime(time: string, override: unknown) {
  if (typeof override === "string") return override;
  const [h, m] = time.split(":").map(Number);
  const due = Math.min(1439, h * 60 + m + 30);
  return (
    String(Math.floor(due / 60)).padStart(2, "0") +
    ":" +
    String(due % 60).padStart(2, "0")
  );
}
export const minutesOf = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h * 60 + m;
};
// The slot a meal most likely belongs to. Rows come in time order, so the
// earlier slot wins a tie. Further away than two hours, it's anyone's guess.
export function nearest(rows: { id: string; time: string }[], clock: string) {
  let best: string | null = null,
    gap = 121;
  for (const { id, time } of rows) {
    const away = Math.abs(minutesOf(time) - minutesOf(clock));
    if (away < gap) [best, gap] = [id, away];
  }
  return best;
}
export function summarize(
  rows: Record<string, unknown>[],
  entries: { slotId?: string | null }[],
  minutes: number,
) {
  return rows.map((row) => {
    const count = entries.filter((e) => e.slotId === row.id).length;
    const remindAt = reminderTime(String(row.time), row.remind_at);
    return {
      id: row.id,
      name: String(row.name),
      time: row.time,
      revision: row.revision,
      customTime: row.remind_at !== null,
      remind: !!row.remind,
      count,
      remindAt,
      missing: !!row.remind && count === 0 && minutes >= minutesOf(remindAt),
    };
  });
}
