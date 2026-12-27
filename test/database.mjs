import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { diary } from "../worker/diary.ts";
// A diary for one synthetic person, created on first use.
export function person(db, zone, now, id = "person-one") {
  db.prepare(
    "INSERT INTO users(id,apple_sub,zone,created_at) VALUES(?,?,?,0) ON CONFLICT(id) DO NOTHING",
  )
    .bind(id, "apple-" + id, zone)
    .run();
  return diary(db, id, zone, now);
}
export function database(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)",
  );
  const dir = new URL("../worker/migrations/", import.meta.url);
  for (const name of readdirSync(dir)
    .filter((n) => /^\d+_.*\.sql$/.test(n))
    .sort()) {
    if (db.prepare("SELECT 1 FROM local_migrations WHERE name=?").get(name))
      continue;
    // Legacy preview databases predate the migration ledger. 0002–0004 are idempotent.
    const baseline =
      name.startsWith("0001_") &&
      db.prepare("SELECT 1 FROM sqlite_schema WHERE name='goals'").get();
    db.exec("BEGIN");
    try {
      if (!baseline) db.exec(readFileSync(new URL(name, dir), "utf8"));
      db.prepare("INSERT INTO local_migrations VALUES(?)").run(name);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return {
    prepare(q) {
      return {
        bind(...args) {
          const statement = db.prepare(q);
          return {
            read: /^\s*(SELECT|WITH)/i.test(q),
            all: () => ({ results: statement.all(...args) }),
            run: () => ({ meta: statement.run(...args) }),
            first: (name) => statement.get(...args)?.[name],
          };
        },
      };
    },
    batch(queries) {
      db.exec("BEGIN");
      try {
        const results = queries.map((stmt) =>
          stmt.read ? stmt.all() : stmt.run(),
        );
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
