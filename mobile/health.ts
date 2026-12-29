// Persist only sequence numbers. Re-read failed rows from the server so newer
// corrections or deletions replace old values before a retry.
type Progress = { through: number; pending: number[] };
function restore(raw: string | null): Progress {
  try {
    const value = JSON.parse(raw || "0");
    const valid = (v: number) => Number.isSafeInteger(v) && v >= 0;
    if (typeof value === "number" && valid(value))
      return { through: value, pending: [] };
    if (
      valid(value.through) &&
      Array.isArray(value.pending) &&
      value.pending.every(
        (n: number) => valid(n) && n > 0 && n <= value.through,
      )
    )
      return value;
  } catch {}
  return { through: 0, pending: [] };
}

export async function exportChanges<T extends { seq: number }>(
  raw: string | null,
  read: (after: number) => Promise<T[]>,
  write: (change: T) => Promise<void>,
  persist: (json: string) => Promise<void>,
) {
  let { through, pending } = restore(raw);
  const failed: number[] = [];
  const attempt = async (item: T) => {
    try {
      await write(item);
    } catch {
      failed.push(item.seq);
    }
  };
  const save = () =>
    persist(JSON.stringify({ through, pending: [...pending, ...failed] }));
  for (;;) {
    const page = await read(through);
    for (const item of page) {
      if (!Number.isSafeInteger(item.seq) || item.seq <= through)
        throw Error("Invalid change order");
      through = item.seq;
      await attempt(item);
    }
    await save();
    if (page.length < 100) break;
  }
  // Retry a page at a time, and stop at one where all are refused again, so that a refresh
  // costs the same however long the history is. Refused ones go to the back and take turns.
  while (pending.length) {
    const before = failed.length;
    const first = pending[0];
    const page = await read(first - 1);
    const last = page.length < 100 ? through : page[page.length - 1].seq;
    const covered = new Set(pending.filter((n) => n >= first && n <= last));
    const due = page.filter((item) => covered.has(item.seq));
    for (const item of due) await attempt(item);
    // One that the feed no longer has was replaced by a newer change.
    pending = pending.filter((n) => !covered.has(n));
    await save();
    if (!covered.size) break;
    if (due.length && failed.length - before === due.length) break;
  }
  return pending.length + failed.length;
}
