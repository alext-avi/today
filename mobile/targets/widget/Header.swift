import CryptoKit
import Foundation

// Separate the choice of subject from the choice of wording. A goal with more
// wording (e.g. protein) should have exactly the same chance as another goal.
struct Header {
  struct Lines: Decodable {
    var long, short: [String]
  }
  private struct Catalog: Decodable {
    typealias ByTime = [String: Lines]
    let goalToReach, limit, allGoals: [String: ByTime]
    let special: [String: [String: Lines]]
    let nothingLogged, slotMissing: ByTime
  }
  private static let catalog = try? JSONDecoder().decode(Catalog.self, from: Data(widgetLines.utf8))

  struct Subject {
    let id, state: String
    var name = ""
    var exact = false
  }
  let period: String
  let subjects: [Subject]
  private let seed: String
  static func spoken(_ line: String?, details: String, privateData: Bool) -> String {
    guard !privateData else { return "Today" }
    guard let line else { return details }
    return line + (line.last?.isPunctuation == true ? " " : ". ") + details
  }

  static func part(_ hour: Int) -> String {
    hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"
  }

  init?(_ s: Summary, date: Date, rows: [DailyTarget], widget: String) {
    guard s.goals != nil, s.valid(date), s.staleSince(date) == nil,
      !rows.isEmpty, TimeZone(identifier: s.zone) != nil
    else { return nil }
    period = Self.part(s.calendar.component(.hour, from: date))
    seed = "\(widget)/\(s.day)/\(period)"
    if s.hasEntries == false {
      subjects = [Subject(id: "empty", state: "empty")]
      return
    }
    func state(_ t: DailyTarget) -> String {
      let value = t.state(s.marker(t, date))
      // A zero-calorie entry leaves the minimum's pace marker at zero too.
      if value == "On pace" && t.total == 0 { return "Behind" }
      // "Nearing" can be based on a lower bound. It cannot promise room.
      return value == "Nearing" && t.unknown > 0 ? "Incomplete" : value
    }
    var options = rows.compactMap { t -> Subject? in
      let key: String
      switch state(t) {
      case "Behind": key = "behind"
      case "On pace": key = "onPace"
      case "Met": key = "met"
      case "Within": key = "within"
      case "Nearing": key = "near"
      case "Over": key = "over"
      default: return nil
      }
      return Subject(
        id: t.key, state: key,
        name: t.key == "vitaminD" ? "vitamin D" : t.label.lowercased(),
        exact: key == "near" && quantity(t.total, t.unit) == quantity(t.amount, t.unit))
    }
    // The visible rows may omit goals by size or by the person's choice.
    let pinned = s.metrics.filter(\.pinned)
    let minimums = Set(pinned.filter { $0.direction == "min" }.map(state))
    if !pinned.contains(where: { ["Over", "Incomplete"].contains(state($0)) }) {
      if minimums == ["Met"] {
        options.append(Subject(id: "all", state: "met"))
      } else if minimums.isSubset(of: ["Met", "On pace"]) {
        options.append(Subject(id: "all", state: "onTrack"))
      } else if minimums == ["Behind"] {
        options.append(Subject(id: "all", state: "toGo"))
      }
    }
    if s.hasEntries == true, let slot = s.missingSlots?.last,
      s.staleSince(date, timestamp: s.remindersAsOf) == nil {
      options.append(Subject(id: "slot", state: "slot", name: slot))
    }
    subjects = options
  }

  // Swift's hashValue changes between launches. Use stable, independent draws.
  private func draw(_ label: String) -> UInt64 {
    SHA256.hash(data: Data((seed + "/" + label).utf8)).prefix(8).reduce(0) {
      ($0 << 8) | UInt64($1)
    }
  }
  // Store one winner per part of the day, including an upcoming part drawn
  // before the next refresh. Other periods have different seeds.
  static func winners(
    _ s: Summary, at date: Date, widget: String, selected: [String], capacity: Int,
    previous: [String]
  ) -> [String] {
    (0...capacity).map { count in
      let rows = s.shown(selected, limit: count).rows
      guard let h = Header(s, date: date, rows: rows, widget: widget),
        let winner = h.pick(keeping: count < previous.count ? previous[count] : nil)
      else { return "" }
      return h.token(winner)
    }
  }

  func pick(keeping previous: String?) -> Subject? {
    if let previous {
      for var subject in subjects {
        if String(draw(subject.id)) == previous { return subject }
        // Widening a limit should not reshuffle still-true wording. Keep
        // the narrower pool until this goal leaves the Nearing state.
        if String(draw(subject.id + "/exact")) == previous {
          subject.exact = subject.state == "near"
          return subject
        }
      }
    }
    guard !subjects.isEmpty else { return nil }
    return subjects[Int(draw("subject") % UInt64(subjects.count))]
  }
  func token(_ subject: Subject) -> String {
    String(draw(subject.id + (subject.exact ? "/exact" : "")))
  }

  func choices(_ subject: Subject) -> [String] {
    guard let catalog = Self.catalog else { return [] }
    let base: Lines?
    let key = subject.state
    switch subject.id {
    case "empty": base = catalog.nothingLogged[period]
    case "slot": base = catalog.slotMissing[period]
    case "all": base = catalog.allGoals[key]?[period]
    default: base = (catalog.goalToReach[key] ?? catalog.limit[key])?[period]
    }
    guard var lines = base else { return [] }
    if let extra = catalog.special[subject.id]?[key] {
      lines.long += extra.long
      lines.short += extra.short
    }
    func allowed(_ line: String) -> Bool {
      !subject.exact || !["room", "left", "under"].contains(where: line.lowercased().contains)
    }
    func fill(_ line: String) -> String {
      if subject.id == "slot" { return line.replacingOccurrences(of: "{slot}", with: subject.name) }
      guard let start = line.range(of: "{goal}")?.lowerBound else { return line }
      let prefix = line[..<start].trimmingCharacters(in: .whitespaces)
      let name =
        prefix.isEmpty || ".!?".contains(prefix.last ?? " ")
        ? subject.name.prefix(1).uppercased() + subject.name.dropFirst() : subject.name
      return line.replacingOccurrences(of: "{goal}", with: name)
    }
    // Independent ranks keep an already truthful line when reaching a limit.
    func ranked(_ items: [String]) -> [String] {
      items.filter(allowed).map { (draw(subject.id + "/" + key + "/" + $0), $0) }
        .sorted { $0.0 < $1.0 }.map { fill($0.1) }
    }
    return Array(ranked(lines.long).prefix(1)) + ranked(lines.short)
  }
}

// Keep only the times at which the winning subjects change. A snapshot or
// refresh must resume the entry already on screen, never a future choice.
struct HeaderPlan: Codable {
  private struct Change: Codable {
    let date: Date
    let picks: [String]
  }
  private var changes: [Change] = []

  func picks(at date: Date) -> [String] {
    changes.last { $0.date <= date }?.picks ?? []
  }

  init(dates: [Date], summary: Summary, widget: String, selected: [String],
    capacity: Int, previous: HeaderPlan?) {
    guard let first = dates.first else { return }
    var rolling = previous?.picks(at: first) ?? []
    for date in dates {
      guard summary.valid(date), summary.staleSince(date) == nil else {
        if changes.isEmpty, let previous { self = previous }
        break
      }
      let next = Header.winners(summary, at: date, widget: widget, selected: selected,
        capacity: capacity, previous: rolling)
      if changes.isEmpty || next != rolling {
        changes.append(Change(date: date, picks: next))
      }
      rolling = next
    }
  }

  static func dates(from now: Date, calendar: Calendar, until midnight: Date) -> [Date] {
    var dates = (Array(stride(from: 0, through: 60, by: 5)) + [90, 120, 150, 180, 210, 240]).map {
      now.addingTimeInterval(Double($0) * 60)
    }
    // Do not leave a morning greeting on screen after noon.
    for hour in [12, 17] {
      if let boundary = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: now),
        boundary > now, boundary <= now.addingTimeInterval(4 * 3600) { dates.append(boundary) }
    }
    return Set(dates).sorted().filter { $0 < midnight }
  }
}
