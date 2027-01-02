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
    // One row per line. An empty period or goal means any. "morning" is a long line
    // that is only true before noon.
    guard run("""
      CREATE TABLE message AS
      WITH groups(kind, state, partner, goal, period, lines) AS (
        SELECT 'goal', s.key, '', g.key, '', s.value
        FROM json_each(?1, '$.goals') g, json_each(g.value) s
        UNION ALL
        SELECT 'all', key, '', '', '', value FROM json_each(?1, '$.all')
        UNION ALL
        SELECT 'empty', 'empty', '', '', key, value FROM json_each(?1, '$.empty')
        UNION ALL
        SELECT 'slot', 'slot', '', '', key, value FROM json_each(?1, '$.slot')
        UNION ALL
        SELECT 'pair', a.key, b.key, g.key, '', g.value
        FROM json_each(?1, '$.pairs') a, json_each(a.value) b, json_each(b.value) g
      )
      SELECT kind, state, partner, replace(goal, 'any', '') AS goal,
        iif(sizes.key='morning', 'morning', replace(period, 'any', '')) AS period,
        replace(sizes.key, 'morning', 'long') AS size, words.value AS copy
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

  // Groups of lines in the order to try them: those about this very goal or pair
  // before those for any, and longer ones first.
  func lines(for subject: Header.Subject, period: String) -> [[String]] {
    let kind = subject.partner != nil ? "pair" :
      (["all", "slot", "empty"].contains(subject.id) ? subject.id : "goal")
    let goal = subject.partner.map { subject.id + "/" + $0.id } ?? subject.id
    var groups: [(name: String, lines: [String])] = []
    let ok = run("""
      SELECT (goal='') || size, copy FROM message
      WHERE kind=? AND state=? AND partner=? AND period IN ('', ?) AND goal IN ('', ?)
      ORDER BY goal='', CASE size WHEN 'long' THEN 0 WHEN 'short' THEN 1 ELSE 2 END
      """, [kind, subject.state, subject.partner?.state ?? "", period, goal]) { name, text in
        if groups.last?.name != name { groups.append((name, [])) }
        groups[groups.count - 1].lines.append(text)
      }
    return ok ? groups.map(\.lines) : []
  }
}
