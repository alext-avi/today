// Persist only sequence numbers. Refused rows are read again from the server, so newer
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

// The server takes up to this many numbers at once.
const group = 50;

export async function exportChanges<T extends { seq: number }>(
  raw: string | null,
  read: (after: number) => Promise<T[]>,
  // Only the changes that are still a meal's latest. `read` brings the newer ones.
  readAgain: (seqs: number[]) => Promise<T[]>,
  write: (change: T) => Promise<void>,
  persist: (json: string) => Promise<void>,
) {
  let { through, pending: waiting } = restore(raw);
  const failed: number[] = [];
  const attempt = async (item: T) => {
    try {
      await write(item);
    } catch {
      failed.push(item.seq);
    }
  };
  const save = () =>
    persist(JSON.stringify({ through, pending: [...waiting, ...failed] }));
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
  // Stop at the first group with a refusal, so that a refresh costs the same however many
  // are waiting. Refused ones go to the back, so every meal gets its turn.
  const before = failed.length;
  while (waiting.length && failed.length === before) {
    const asked = waiting.slice(0, group);
    for (const item of await readAgain(asked)) await attempt(item);
    waiting = waiting.slice(group);
    await save();
  }
  return waiting.length + failed.length;
}
