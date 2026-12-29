import { createHash } from "node:crypto";
import { z } from "zod";
import { Conflict, diary } from "./diary.ts";
import { configured, post, pushToken, type PushEnv } from "./push.ts";

// Entries logged together, such as a lunch, arrive within seconds of each other.
const SETTLE = 5000;
// iOS gives each widget a limited number of refreshes a day.
const GAP = 60000;
// The phone that made a change reloads its own widgets. Check on it later, in case
// it never got the reply.
const OWN = 30000;
// After that, the widget's own schedule has to do.
const TRIES = 3;
type Totals = Awaited<ReturnType<ReturnType<typeof diary>["totals"]>>;
export const widgetInput = z.strictObject({ token: pushToken.nullable() });

// Only what a widget draws, so other changes don't use up its refreshes.
function digest({ day, zone, calories, goals, targets }: Totals) {
  const shown = [
    day,
    zone,
    calories,
    goals && [goals.calories, goals.calorieDirection, goals.wake, goals.sleep],
    targets
      .filter((t) => t.pinned)
      .map((t) => [t.key, t.direction, t.amount, t.total, t.unknown]),
  ];
  return createHash("sha256").update(JSON.stringify(shown)).digest("base64url");
}

// Saves where to reach the widgets of the phone signed in with `session`, and which
// totals it is being given. A null token means its last widget was removed.
export async function registerWidget(
  env: PushEnv,
  who: { userId: string; session: string },
  { token }: z.infer<typeof widgetInput>,
  totals: Totals,
) {
  const { DB: db } = env;
  if (!token) {
    await db
      .prepare("DELETE FROM widget_devices WHERE session_id=? AND user_id=?")
      .bind(who.session, who.userId)
      .run();
    return;
  }
  if (!configured(env)) return;
  await db.batch([
    // The phone may have changed hands since this token was saved.
    db
      .prepare("DELETE FROM widget_devices WHERE token=? AND session_id!=?")
      .bind(token, who.session),
    // Keep a person's ten newest phones, as for reminders.
    db
      .prepare(
        "DELETE FROM widget_devices WHERE user_id=?1 AND session_id!=?2 AND rowid NOT IN (SELECT rowid FROM widget_devices WHERE user_id=?1 AND session_id!=?2 ORDER BY rowid DESC LIMIT 9)",
      )
      .bind(who.userId, who.session),
    // Widgets fetch every 20 minutes or so. Write only when something changed.
    db
      .prepare(
        "INSERT INTO widget_devices(session_id,user_id,token,seen) VALUES(?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET token=excluded.token,seen=excluded.seen,tries=0,pushed=NULL,attempt=NULL WHERE token!=excluded.token OR seen!=excluded.seen OR pushed IS NOT NULL OR attempt IS NOT NULL",
      )
      .bind(who.session, who.userId, token, digest(totals)),
  ]);
}

const send = (env: PushEnv, token: string) =>
  post(
    env,
    token,
    {
      type: "widgets",
      topic: ".push-type.widgets",
      // A phone that is offline for longer refreshes by itself.
      expiration: Math.floor(Date.now() / 1000) + 3600,
    },
    // Nothing about the diary: the widget fetches totals with its own credential.
    { aps: { "content-changed": true } },
  );
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// Runs `changed` after every action that may have changed the diary. A write can
// commit and still fail while reading the result back, so only refusals are skipped.
export function watched(
  store: ReturnType<typeof diary>,
  changed: () => void,
): ReturnType<typeof diary> {
  const after =
    <A extends unknown[], R>(work: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        const result = await work(...args);
        changed();
        return result;
      } catch (e) {
        if (!(e instanceof Conflict || e instanceof z.ZodError)) changed();
        throw e;
      }
    };
  const apply = after(store.apply);
  return {
    ...store,
    // Pass everything on: Siri adds the version the person confirmed.
    apply: (...args) =>
      args[0] === "get_today" || args[0] === "suggest_pantry"
        ? store.apply(...args)
        : apply(...args),
    welcomeGoals: after(store.welcomeGoals),
  };
}

// Call after a committed change. `from` is the session of the phone that made it.
export async function widgetsChanged(
  env: PushEnv,
  userId: string,
  from?: string,
  { now = Date.now, wait = sleep, deliver = send } = {},
) {
  if (!configured(env)) return;
  const at = now();
  // Only the first change of a burst claims the check, and later ones ride along.
  // Coalesced edits can leave and return to an accepted but unfetched
  // snapshot. Compare those bursts against the actual fetch again.
  const { results } = await env.DB.prepare(
    `WITH next AS (SELECT session_id AS id,max(?1+iif(session_id IS ?4,?5,0),pushed_at+?2) AS at FROM widget_devices WHERE user_id=?3)
    UPDATE widget_devices SET due=min(coalesce(due,next.at),next.at),tries=0,attempt=NULL,
      pushed=iif(due IS NOT NULL AND tries=0,NULL,pushed)
    FROM next WHERE session_id=next.id AND (due IS NULL OR due>next.at OR tries>0 OR pushed IS NOT NULL) RETURNING due`,
  )
    .bind(at + SETTLE, GAP, userId, from ?? null, OWN)
    .all<{ due: number }>();
  // The cron takes the ones that must wait longer.
  if (!results.some((r) => r.due <= at + SETTLE)) return;
  await wait(SETTLE);
  await refreshWidgets(env, now(), { userId, deliver });
}

// Tells widgets that are due to refresh, if their totals really changed. That skips
// retried requests and changes that a widget doesn't show.
export async function refreshWidgets(
  env: PushEnv,
  now: number,
  { userId, deliver = send }: { userId?: string; deliver?: typeof send } = {},
) {
  if (!configured(env)) return;
  const { DB: db } = env;
  // Reserve the next attempt before reading totals. Cron can recover even if
  // the Worker stops mid-batch. A later change resets tries and owns its check.
  const attempt = crypto.randomUUID();
  const { results } = await db
    .prepare(
      "UPDATE widget_devices SET attempt=?5,tries=tries+1,due=iif(tries+1<?3,?1+?4,NULL) WHERE session_id IN (SELECT session_id FROM widget_devices WHERE due<=?1 AND (?2 IS NULL OR user_id=?2) ORDER BY due LIMIT 20) RETURNING session_id,user_id,token,seen,pushed,(SELECT zone FROM users WHERE id=user_id) AS zone",
    )
    .bind(now, userId ?? null, TRIES, GAP, attempt)
    .all<{
      session_id: string;
      user_id: string;
      token: string;
      seen: string;
      pushed: string | null;
      zone: string;
    }>();
  const current = new Map<string, string>();
  for (const { session_id, user_id, token, seen, pushed, zone } of results)
    // One person's failure must not stop everyone after them.
    try {
      let next = current.get(user_id);
      if (!next) {
        next = digest(await diary(db, user_id, zone, new Date(now)).totals());
        current.set(user_id, next);
      }
      let accepted = pushed;
      if (next !== (pushed ?? seen)) {
        const claim = await db
          .prepare(
            "UPDATE widget_devices SET pushed_at=?1 WHERE session_id=?2 AND token=?3 AND attempt=?4 AND pushed_at+?5<=?1",
          )
          .bind(now, session_id, token, attempt, GAP)
          .run();
        if (!claim.meta.changes) continue;
        const status = await deliver(env, token).catch(() => 503);
        if (status !== 200) console.warn("Widget refresh failed", status);
        if (status === 410) {
          await db
            .prepare(
              "DELETE FROM widget_devices WHERE session_id=? AND token=? AND attempt=?",
            )
            .bind(session_id, token, attempt)
            .run();
          continue;
        }
        if (status === 429 || status >= 500) continue;
        if (status === 200) accepted = next;
      }
      // Keep any newer widget fetch and any check queued during delivery.
      await db
        .prepare(
          "UPDATE widget_devices SET pushed=?,due=NULL,tries=0,attempt=NULL WHERE session_id=? AND token=? AND attempt=?",
        )
        .bind(accepted, session_id, token, attempt)
        .run();
    } catch {
      console.warn("Widget refresh skipped");
    }
}
