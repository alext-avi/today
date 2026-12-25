import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
export function database(path = ":memory:") {
  const db = new DatabaseSync(path);
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='goals'").get())
    db.exec(
      readFileSync(
        new URL("../worker/migrations/0001_today.sql", import.meta.url),
        "utf8",
      ),
    );
  db.exec(
    readFileSync(
      new URL("../worker/migrations/0002_pantry.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../worker/migrations/0003_waking_hours.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../worker/migrations/0004_diagnostics.sql", import.meta.url),
      "utf8",
    ),
  );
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
