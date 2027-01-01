import Foundation
import SQLite3

// Shared by all timelines in the extension. Only the bundled catalog is stored.
// Each read has its own statement on a serialized, read-only connection.
final class MessageCatalog {
  static let shared = MessageCatalog()
  private let db: OpaquePointer
  private(set) var pairs: [(first: String, second: String)] = []

  private init?() {
    var handle: OpaquePointer?
    let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
    guard sqlite3_open_v2(":memory:", &handle, flags, nil) == SQLITE_OK, let handle else {
      sqlite3_close(handle)
      return nil
    }
    db = handle
    // Normalize the existing time-specific sets, nutrient-only extras and
    // two-goal templates once. An empty period or goal means any.
    guard run("""
      CREATE TABLE message AS
      WITH groups(kind, state, partner, goal, period, lines) AS (
        SELECT 'goal', g.key, '', '', p.key, p.value
        FROM json_each(?1, '$.goalToReach') g, json_each(g.value) p
        UNION ALL
        SELECT 'goal', g.key, '', '', p.key, p.value
        FROM json_each(?1, '$.limit') g, json_each(g.value) p
        UNION ALL
        SELECT 'goal', s.key, '', g.key, '', s.value
        FROM json_each(?1, '$.special') g, json_each(g.value) s
        UNION ALL
        SELECT 'all', g.key, '', '', p.key, p.value
        FROM json_each(?1, '$.allGoals') g, json_each(g.value) p
        UNION ALL
        SELECT 'empty', 'empty', '', '', key, value FROM json_each(?1, '$.nothingLogged')
        UNION ALL
        SELECT 'slot', 'slot', '', '', key, value FROM json_each(?1, '$.slotMissing')
        UNION ALL
        SELECT 'pair', a.key, b.key, '', '', b.value
        FROM json_each(?1, '$.pairs') a, json_each(a.value) b
      )
      SELECT kind, state, partner, goal, period, sizes.key AS size, words.value AS copy
      FROM groups, json_each(lines) sizes, json_each(sizes.value) words
      """, [widgetLines]),
      run("CREATE INDEX matching ON message(kind, state, partner, period, goal)"),
      run("PRAGMA query_only=ON")
    else { return nil }
    var rules: [(String, String)] = []
    guard run("SELECT DISTINCT state, partner FROM message WHERE kind='pair' ORDER BY 1,2",
      [], { rules.append(($0, $1)) }) else { return nil }
    pairs = rules
  }

  deinit { sqlite3_close(db) }

  private func run(
    _ sql: String, _ values: [String] = [], _ row: ((String, String) -> Void)? = nil
  ) -> Bool {
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return false }
    defer { sqlite3_finalize(statement) }
    let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    for (index, value) in values.enumerated() {
      guard sqlite3_bind_text(statement, Int32(index + 1), value, -1, transient) == SQLITE_OK
      else { return false }
    }
    var result = sqlite3_step(statement)
    while result == SQLITE_ROW {
      guard let first = sqlite3_column_text(statement, 0),
        let second = sqlite3_column_text(statement, 1) else { return false }
      row?(String(cString: first), String(cString: second))
      result = sqlite3_step(statement)
    }
    return result == SQLITE_DONE
  }

  func lines(for subject: Header.Subject, period: String) -> (long: [String], short: [String]) {
    let kind = subject.partner != nil ? "pair" :
      (["all", "slot", "empty"].contains(subject.id) ? subject.id : "goal")
    var long: [String] = [], short: [String] = []
    let ok = run("""
      SELECT size, copy FROM message
      WHERE kind=? AND state=? AND partner=? AND period IN ('', ?) AND goal IN ('', ?)
      """, [kind, subject.state, subject.partner?.state ?? "", period, subject.id]) { size, text in
        if size == "long" { long.append(text) } else { short.append(text) }
      }
    return ok ? (long, short) : ([], [])
  }
}
