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
  const { through, pending } = restore(raw);
  const retry = new Set(pending);
  let after = pending.reduce((min, n) => Math.min(min, n - 1), through);
  const failed: number[] = [];
  for (;;) {
    const page = await read(after);
    for (const item of page) {
      if (!Number.isSafeInteger(item.seq) || item.seq <= after)
        throw Error("Invalid change order");
      after = item.seq;
      if (after <= through && !retry.has(after)) continue;
      try {
        await write(item);
      } catch {
        failed.push(after);
      }
    }
    // Keep outstanding retries on unread pages if we stop between requests.
    const checkpoint: Progress = {
      through: Math.max(through, after),
      pending: [...failed, ...pending.filter((n) => n > after)],
    };
    await persist(JSON.stringify(checkpoint));
    if (page.length < 100) return checkpoint.pending.length;
  }
}
