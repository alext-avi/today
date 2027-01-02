import CryptoKit
import Foundation

struct Header {
  struct Partner {
    let id, state, name: String
  }
  struct Subject {
    let id, state: String
    var name = ""
    var partner: Partner?
    // Still true, but only worth keeping if it is already on screen.
    var held = false
    // Without a row of its own, so its line has to name it.
    var hidden = false
    // A finished goal beats a strong start, which beats a gap, a limit or a reminder.
    var rank: Int {
      let states = [state, partner?.state]
      return states.contains("met") ? 2 : states.contains("standout") ? 1 : 0
    }
    var identity: String {
      // A win that slips away doesn't hand its turn to a gap in the same goal.
      guard let partner else { return id + (rank > 0 ? "/win" : "") }
      return "pair/\(id)/\(state)/\(partner.id)/\(partner.state)"
    }
  }
  let period: String
  let subjects: [Subject]
  private(set) var pairs: [Subject] = []
  private let seed: String
  static func spoken(_ line: String?, details: String, privateData: Bool) -> String {
    guard !privateData else { return "nackly" }
    guard let line else { return details }
    return line + (line.last?.isPunctuation == true ? " " : ". ") + details
  }

  static func part(_ hour: Int) -> String {
    hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"
  }

  init?(_ s: Summary, date: Date, rows: [DailyTarget], widget: String, selected: [String]) {
    guard s.goals != nil, s.valid(date), s.staleSince(date) == nil,
      !rows.isEmpty, TimeZone(identifier: s.zone) != nil
    else { return nil }
    let part = Self.part(s.calendar.component(.hour, from: date))
    period = part
    seed = "\(widget)/\(s.day)/\(period)"
    if s.hasEntries == false {
      subjects = [Subject(id: "empty", state: "empty")]
      return
    }
    // Only what a friend would mention. An ordinary day so far says nothing. A goal has
    // to pass a mark to get a turn, and may slip a little before it loses it.
    func subject(_ t: DailyTarget) -> Subject? {
      let marker = s.marker(t, date)
      let key: String
      var held = false
      switch t.state(marker) {
      case "Met": key = "met"
      case "Over": key = "over"
      case "On pace" where t.gap(0.5) >= 0 && t.gap(marker + 0.1) >= 0:
        key = "standout"
        held = t.gap(marker + 0.2) < 0
      // The marker alone makes nothing urgent in the morning.
      case "Behind" where part != "morning" && t.gap(marker - 0.1) <= 0:
        key = "behind"
        held = t.gap(marker - 0.2) > 0
      // "Nearing" also covers a total that is only ahead of pace, and one that is a
      // lower bound. That one cannot promise room.
      case "Nearing" where t.unknown == 0 && t.gap(0.8) >= 0:
        key = quantity(t.total, t.unit) == quantity(t.amount, t.unit) ? "at" : "near"
        held = t.gap(0.85) < 0
      default: return nil
      }
      return Subject(
        id: t.key, state: key,
        name: t.key == "vitaminD" ? "vitamin D" : t.label.lowercased(), held: held,
        hidden: !rows.contains { $0.key == t.key })
    }
    // The rows may fall back to other pins when every chosen goal is
    // unpinned. Do not use that fallback to name an unchosen nutrient.
    func included(_ t: DailyTarget) -> Bool {
      selected.isEmpty || t.key == "calories" || selected.contains(t.key)
    }
    // The visible rows may omit goals by size or by the person's choice. A line can be
    // about a pinned goal below the fold, but not about one that wasn't chosen.
    let pinned = s.metrics.filter(\.pinned)
    var options = pinned.filter(included).compactMap(subject)
    let eligible = options.sorted { $0.id < $1.id }
    for rule in MessageCatalog.shared?.pairs ?? [] {
      for first in eligible where first.state == rule.first {
        for second in eligible where second.state == rule.second && first.id != second.id {
          if rule.first == rule.second && first.id > second.id { continue }
          var pair = first
          pair.partner = Partner(id: second.id, state: second.state, name: second.name)
          pair.held = first.held || second.held
          pair.hidden = false
          pairs.append(pair)
        }
      }
    }
    // A limit with unknown amounts may be passed already.
    if pinned.contains(where: { $0.outcome == "met" }), pinned.allSatisfy({
      $0.outcome == "met" || ($0.direction == "max" && $0.outcome == nil && $0.unknown == 0)
    }) {
      options.append(Subject(id: "all", state: "met"))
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
      guard let h = Header(s, date: date, rows: rows, widget: widget, selected: selected),
        let winner = h.pick(keeping: count < previous.count ? previous[count] : nil)
      else { return "" }
      return h.token(winner)
    }
  }

  func pick(keeping previous: String?) -> Subject? {
    let all = pairs + subjects
    let fresh = all.filter { !$0.held }
    let best = fresh.map(\.rank).max() ?? 0
    // Keep the turn until something better comes along.
    if let kept = all.first(where: { token($0) == previous }), kept.rank >= best { return kept }
    func drawn(_ label: String, _ list: [Subject]) -> Subject? {
      let top = list.filter { !$0.held && $0.rank == best }
      return top.isEmpty ? nil : top[Int(draw(label) % UInt64(top.count))]
    }
    // However many pairs there are, they get at most half of the turns.
    let pair = drawn("pair", pairs)
    guard let single = drawn("subject", subjects) else { return pair }
    return draw("combine") % 2 == 0 ? single : pair ?? single
  }
  func token(_ subject: Subject) -> String {
    String(draw(subject.identity))
  }

  func choices(_ subject: Subject) -> [String] {
    // A pair or a goal without a row needs its name, which can be too wide. Then try the
    // pair's better half and, last, everything else, wins and visible goals first.
    if let partner = subject.partner {
      let halves = subjects.filter { [subject.id, partner.id].contains($0.id) }
      return lines(subject) + (halves.max { $0.rank < $1.rank }.map(choices) ?? [])
    }
    guard subject.hidden else { return lines(subject) }
    func place(_ other: Subject) -> Int { other.rank * 2 + (other.hidden ? 0 : 1) }
    let others = subjects.filter { !$0.held && $0.id != subject.id }
    return lines(subject) + others.sorted { place($0) > place($1) }.flatMap(lines)
  }

  private func lines(_ subject: Subject) -> [String] {
    func fill(_ line: String) -> String {
      if subject.id == "slot" { return line.replacingOccurrences(of: "{slot}", with: subject.name) }
      func replace(_ line: String, _ token: String, _ name: String) -> String {
        guard let start = line.range(of: token)?.lowerBound else { return line }
        let prefix = line[..<start].trimmingCharacters(in: .whitespaces)
        let capital = prefix.isEmpty || ".!?".contains(prefix.last ?? " ")
        let label = capital ? name.prefix(1).uppercased() + name.dropFirst() : name
        return line.replacingOccurrences(of: token, with: label)
      }
      let first = replace(line, "{goal}", subject.name)
      guard let partner = subject.partner else { return first }
      return replace(first, "{goal2}", partner.name)
    }
    // Within a group the order is random but stable. Names can make a line too long.
    let choices = (MessageCatalog.shared?.lines(for: subject, period: period) ?? []).flatMap {
      $0.map { (draw(subject.identity + "/" + subject.state + "/" + $0), fill($0)) }
        .sorted { $0.0 < $1.0 }.map(\.1)
    }.filter { $0.count <= 40 && (!subject.hidden || $0.lowercased().contains(subject.name.lowercased())) }
    return choices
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
    // Do not leave a line about the morning on screen after noon.
    for hour in [12, 17] {
      if let boundary = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: now),
        boundary > now, boundary <= now.addingTimeInterval(4 * 3600) { dates.append(boundary) }
    }
    return Set(dates).sorted().filter { $0 < midnight }
  }
}
