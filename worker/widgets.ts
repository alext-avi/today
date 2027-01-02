import { createHash } from "node:crypto";
import { z } from "zod";
import { diagnostics } from "./diagnostics.ts";
import { Conflict, diary } from "./diary.ts";
import { BadGoal } from "./nutrients.ts";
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
// Send this many at once, so 20 slow pushes still finish before the next cron run.
const AT_ONCE = 5;
type Totals = Awaited<ReturnType<ReturnType<typeof diary>["totals"]>>;
export const widgetInput = z.strictObject({ token: pushToken.nullable() });

// Only what a widget draws, so other changes don't use up its refreshes.
function digest({
  day,
  zone,
  calories,
  goals,
  targets,
  hasEntries,
  missingSlots,
}: Totals) {
  const shown = [
    day,
    zone,
    hasEntries,
    hasEntries ? missingSlots?.at(-1) : null,
    calories,
    goals && [
      goals.calories,
      goals.calorieDirection,
      goals.wake,
      goals.sleep,
      goals.activity,
    ],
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
  now = Date.now(),
) {
  const { DB: db } = env;
  if (!token) {
    await db
      .prepare("DELETE FROM widget_devices WHERE session_id=? AND user_id=?")
      .bind(who.session, who.userId)
      .run();
    return "unregister";
  }
  if (!configured(env)) return "unconfigured";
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
    // The diary may have changed since these totals were read, so check them later.
    db
      .prepare(
        "INSERT INTO widget_devices(session_id,user_id,token,seen,due) VALUES(?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET token=excluded.token,seen=excluded.seen,pushed=NULL,tries=0,attempt=NULL,due=coalesce(due,excluded.due) WHERE token!=excluded.token OR seen!=excluded.seen OR pushed IS NOT NULL",
      )
      .bind(who.session, who.userId, token, digest(totals), now + GAP),
  ]);
  return "register";
}

// These labels are fixed. Never include tokens, digests or APNs response text.
async function outcome(
  db: D1Database,
  user: string,
  operation: "apns" | "transport",
  status: number,
  started: number,
) {
  console.info("Widget delivery", operation, status);
  try {
    await diagnostics(db).record(
      crypto.randomUUID(),
      "widget",
      operation,
      status,
      Date.now() - started,
      user,
    );
  } catch {
    console.warn("diagnostic write failed");
  }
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
        if (!(
          e instanceof Conflict ||
          e instanceof BadGoal ||
          e instanceof z.ZodError
        ))
          changed();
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
    saveActivity: after(store.saveActivity),
  };
}

// Apple accepting a push doesn't mean the widget fetched. Once totals have left the
// ones it was told about, coming back to them is news again. Repeated requests leave
// totals as they are, so they change nothing here.
async function forgetPushed(db: D1Database, userId: string, now: number) {
  const { results } = await db
    .prepare(
      "SELECT session_id,pushed,pushed_at,zone FROM widget_devices JOIN users ON users.id=user_id WHERE user_id=? AND pushed IS NOT NULL",
    )
    .bind(userId)
    .all<{
      session_id: string;
      pushed: string;
      pushed_at: number;
      zone: string;
    }>();
  if (!results.length) return;
  const next = digest(
    await diary(db, userId, results[0].zone, new Date(now)).totals(true),
  );
  // Match that push by time and digest, as Apple may answer meanwhile. Check again
  // too, in case this write is slow and an undo has already been checked.
  const left = results
    .map((r) => ({ ...r, told: r.pushed.split(":").pop()! }))
    .filter((r) => r.told !== next);
  if (left.length)
    await db.batch(
      left.map(({ session_id, told, pushed_at }) =>
        db
          .prepare(
            "UPDATE widget_devices SET pushed=NULL,tries=0,attempt=NULL,due=coalesce(due,?3) WHERE session_id=?1 AND substr(pushed,-length(?2))=?2 AND pushed_at=?4",
          )
          .bind(session_id, told, now, pushed_at),
      ),
    );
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
  // Nobody is waiting on an overdue one until the cron runs, so claim that too.
  const { results } = await env.DB.prepare(
    `WITH next AS (SELECT session_id AS id,max(?1+iif(session_id IS ?4,?5,0),pushed_at+?2) AS at FROM widget_devices WHERE user_id=?3)
    UPDATE widget_devices SET due=min(coalesce(due,next.at),next.at),tries=0,attempt=NULL FROM next WHERE session_id=next.id AND (due IS NULL OR due<=?6 OR due>next.at OR attempt IS NOT NULL) RETURNING due`,
  )
    .bind(at + SETTLE, GAP, userId, from ?? null, OWN, at)
    .all<{ due: number }>();
  console.info(
    "Widget delivery",
    results.length ? "scheduled" : "unchanged",
    200,
  );
  // The check is saved, so failing here can only cost a refresh.
  await forgetPushed(env.DB, userId, at).catch(() =>
    console.warn("Widget refresh skipped"),
  );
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
  // the Worker stops mid-batch. A later change takes the check away from this one.
  const attempt = crypto.randomUUID();
  const { results } = await db
    .prepare(
      "UPDATE widget_devices SET attempt=?5,tries=tries+1,due=iif(tries+1<?3,?1+?4,NULL) WHERE session_id IN (SELECT session_id FROM widget_devices WHERE due<=?1 AND pushed_at<=?1-?4 AND (?2 IS NULL OR user_id=?2) ORDER BY due LIMIT 20) RETURNING session_id,user_id,token,seen,pushed,(SELECT zone FROM users WHERE id=user_id) AS zone",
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
  const current = new Map<string, Promise<string>>();
  const check = async ({
    session_id,
    user_id,
    token,
    seen,
    pushed,
    zone,
  }: (typeof results)[number]) => {
    // One person's failure must not stop everyone after them.
    try {
      if (!current.has(user_id))
        current.set(
          user_id,
          diary(db, user_id, zone, new Date(now)).totals(true).then(digest),
        );
      const next = await current.get(user_id)!;
      // Back to what the widget shows: whatever it was told no longer counts.
      let after = next === seen ? null : pushed;
      let held = pushed;
      if (next !== seen && next !== pushed) {
        // Until Apple answers, `pushed` starts with the attempt. A fetch clears it.
        held = `${attempt}:${next}`;
        const claim = await db
          .prepare(
            "UPDATE widget_devices SET pushed=?1,pushed_at=?2 WHERE session_id=?3 AND token=?4 AND attempt=?5 AND seen=?6 AND pushed_at<=?2-?7",
          )
          .bind(held, now, session_id, token, attempt, seen, GAP)
          .run();
        if (!claim.meta.changes) return;
        const started = Date.now();
        const result = await deliver(env, token).catch(() => null);
        const status = result ?? 503;
        await outcome(
          db,
          user_id,
          result === null ? "transport" : "apns",
          status,
          started,
        );
        if (status === 410) {
          await db
            .prepare(
              "DELETE FROM widget_devices WHERE session_id=? AND token=? AND attempt=?",
            )
            .bind(session_id, token, attempt)
            .run();
          return;
        }
        if (status === 429 || status >= 500) return;
        after = status === 200 ? next : null;
      } else {
        console.info(
          "Widget delivery",
          next === seen ? "caught_up" : "already_sent",
          200,
        );
      }
      // Leave alone whatever a fetch or a newer check has set meanwhile.
      await db
        .prepare(
          "UPDATE widget_devices SET pushed=iif(pushed IS ?5 AND (attempt=?1 OR ?6),?2,pushed),due=iif(attempt=?1,NULL,due),tries=iif(attempt=?1,0,tries),attempt=nullif(attempt,?1) WHERE session_id=?3 AND token=?4",
        )
        .bind(attempt, after, session_id, token, held, +(held !== pushed))
        .run();
    } catch {
      console.warn("Widget refresh skipped");
    }
  };
  for (let i = 0; i < results.length; i += AT_ONCE)
    await Promise.all(results.slice(i, i + AT_ONCE).map(check));
}
