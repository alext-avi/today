export type Outcome = {
  source: string;
  operation: string;
  at: number;
  status: number;
};

export type Receipt = {
  source: "app" | "widget";
  requestId: string;
  result: string;
  ms: number;
  at: number;
};
export type Report = Outcome | Receipt;

export class ResponseError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function uploadOutcomes(
  events: Report[],
  send: (batch: Report[]) => Promise<unknown>,
) {
  const voice = (e: Report) =>
    "operation" in e &&
    e.source === "siri" &&
    ["meal", "favorite"].includes(e.operation);
  for (let i = 0; i < events.length; i += 20) {
    const batch = events.slice(i, i + 20);
    try {
      await send(batch);
    } catch (error) {
      // Older Workers reject the whole batch before inserting any rows.
      if (!(
        error instanceof ResponseError &&
        error.status === 400 &&
        batch.some((e) => "requestId" in e || voice(e))
      ))
        throw error;
      const legacy = batch.filter((e) => !("requestId" in e));
      if (legacy.length)
        await send(
          legacy.map((e) => (voice(e) ? { ...e, operation: "network" } : e)),
        );
    }
  }
}

export function queueReport(
  queue: Map<string, Report>,
  id: string,
  report: Receipt,
) {
  queue.set(id, report);
  // Device failures stay until acknowledged, even on a long offline run.
  if (queue.size <= 64) return;
  let oldest: string | undefined;
  let count = 0;
  for (const [key, item] of queue) {
    if (!("requestId" in item)) continue;
    oldest ??= key;
    if (++count > 64) {
      queue.delete(oldest);
      break;
    }
  }
}
