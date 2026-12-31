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

// Starts each export when the one before has ended, so they never share a place in the feed.
// Signing out, or turning the export off, ends the ones that began before it.
export function exportsInTurn() {
  let last: Promise<unknown> = Promise.resolve();
  let stops = 0;
  return {
    stop: () => {
      stops++;
    },
    // Taken when an export begins. Throws once it has been stopped.
    guard: () => {
      const before = stops;
      return () => {
        if (stops !== before) throw Error("Export stopped");
      };
    },
    run: <T>(job: () => Promise<T>) => {
      const next = last.then(job, job);
      last = next;
      return next;
    },
  };
}

// A brief run, for the seconds that iOS gives a closed app, takes one page of new changes
// and one of retries.
export async function exportChanges<T extends { seq: number }>(
  raw: string | null,
  read: (after: number) => Promise<T[]>,
  write: (change: T) => Promise<void>,
  persist: (json: string) => Promise<void>,
  still: () => void,
  brief = false,
) {
  let { through, pending } = restore(raw);
  const failed: number[] = [];
  const attempt = async (item: T) => {
    still();
    try {
      await write(item);
    } catch {
      failed.push(item.seq);
    }
  };
  const save = () => {
    still();
    return persist(
      JSON.stringify({ through, pending: [...pending, ...failed] }),
    );
  };
  // Changes come in order, after the one the phone asked for.
  const next = async (after: number) => {
    still();
    const page = await read(after);
    let last = after;
    for (const { seq } of page) {
      if (!Number.isSafeInteger(seq) || seq <= last)
        throw Error("Invalid change order");
      last = seq;
    }
    return page;
  };
  for (;;) {
    const page = await next(through);
    for (const item of page) {
      through = item.seq;
      await attempt(item);
    }
    await save();
    if (brief || page.length < 100) break;
  }
  // Retry a page at a time, and stop at one where all are refused again, so that a refresh
  // costs the same however long the history is. Refused ones go to the back and take turns.
  while (pending.length) {
    const before = failed.length;
    const first = pending[0];
    const page = await next(first - 1);
    const last = page.length < 100 ? through : page[page.length - 1].seq;
    const covered = new Set(pending.filter((n) => n >= first && n <= last));
    const due = page.filter((item) => covered.has(item.seq));
    for (const item of due) await attempt(item);
    // One that the feed no longer has was replaced by a newer change.
    pending = pending.filter((n) => !covered.has(n));
    await save();
    if (brief || (due.length && failed.length - before === due.length)) break;
  }
  return pending.length + failed.length;
}
