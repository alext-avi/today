import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
export function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../worker/migrations/0001_today.sql", import.meta.url),
      "utf8",
    ),
  );
  return {
    prepare(q) {
      return {
        bind(...args) {
          const statement = db.prepare(q);
          return {
            all: () => ({ results: statement.all(...args) }),
            run: () => ({ meta: statement.run(...args) }),
            first: (name) => statement.get(...args)?.[name],
          };
        },
      };
    },
    batch: (queries) => queries.map((stmt) => stmt.all()),
  };
}
