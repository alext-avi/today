export type Outcome = {
  source: string;
  operation: string;
  at: number;
  status: number;
};

export class ResponseError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function uploadOutcomes(
  events: Outcome[],
  send: (batch: Outcome[]) => Promise<unknown>,
) {
  const voice = (e: Outcome) =>
    e.source === "siri" && ["meal", "favorite"].includes(e.operation);
  for (let i = 0; i < events.length; i += 20) {
    const batch = events.slice(i, i + 20);
    try {
      await send(batch);
    } catch (error) {
      // Older Workers reject the whole batch before inserting any rows.
      if (!(
        error instanceof ResponseError &&
        error.status === 400 &&
        batch.some(voice)
      ))
        throw error;
      await send(
        batch.map((e) => (voice(e) ? { ...e, operation: "network" } : e)),
      );
    }
  }
}
