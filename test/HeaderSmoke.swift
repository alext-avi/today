import Foundation

@main struct HeaderSmoke {
  static func main() throws {
    let date = ISO8601DateFormatter().date(from: "2026-12-28T17:00:00Z")!
    let now = "2026-12-28T17:00:00.000Z"
    func goal(
      _ key: String, _ total: Double, _ direction: String = "min", unknown: Int = 0,
      pinned: Bool = true
    ) -> DailyTarget {
      DailyTarget(
        key: key, direction: direction, amount: 100, total: total, unknown: unknown, pinned: pinned)
    }
    func day(_ goals: [DailyTarget], calories: Int = 1000) -> Summary {
      Summary(
        day: "2026-12-28", zone: "America/New_York", asOf: now, calories: calories, protein: 0,
        goals: Goals(calories: 2000, protein: 0), targets: goals)
    }
    func header(_ s: Summary, _ limit: Int = 5, _ widget: String = "Today") -> Header {
      Header(s, date: date, rows: s.shown([], limit: limit).rows, widget: widget)!
    }
    func group(_ s: Summary) -> String? {
      header(s, 0).subjects.first { $0.id == "all" }?.state
    }
    let met = goal("fiber", 100)
    let behind = goal("protein", 10)
    let onPace = goal("iron", 50)
    let incomplete = goal("sugar", 0, "max", unknown: 1)
    precondition(header(day([])).period == "afternoon")
    precondition(
      [0, 11, 12, 16, 17, 23].map(Header.part) == [
        "morning", "morning", "afternoon", "afternoon", "evening", "evening",
      ])
    precondition(group(day([met, behind])) == nil)
    precondition(group(day([met, incomplete])) == nil)
    precondition(group(day([met], calories: 2100)) == nil)
    precondition(group(day([met, goal("iron", 0, pinned: false)])) == "met")
    precondition(group(day([behind])) == "toGo")
    precondition(group(day([met, onPace])) == "onTrack")
    precondition(group(day([])) == "onTrack")
    let uncertain = day([met, goal("sodium", 90, "max", unknown: 1)])
    precondition(group(uncertain) == nil)
    precondition(!header(uncertain).subjects.contains { $0.id == "sodium" })
    precondition(header(day([goal("fat", 99.7, "max")])).subjects.last { $0.id == "fat" }!.exact)
    let mixed = header(
      day([met, onPace, behind, incomplete, goal("fat", 101, "max"), goal("vitaminD", 5, "max")]), 6
    )
    precondition(
      mixed.subjects.map(\.state) == ["near", "met", "onPace", "behind", "over", "within"])
    precondition(mixed.subjects.last?.name == "vitamin D")
    for subject in mixed.subjects {
      let choices = mixed.choices(subject)
      precondition(choices.count >= 12 && !choices.joined().contains("{goal}"))
    }
    for index in 0..<100 {
      let h = header(day([], calories: 2000), 0, "widget-\(index)")
      let lines = h.choices(h.subjects[0])
      precondition(
        !lines.isEmpty
          && lines.allSatisfy { line in
            !["under", "left", "room"].contains(where: line.lowercased().contains)
          })
    }
    for hour in [11, 12, 17] {
      let instant = date.addingTimeInterval(Double(hour - 12) * 3600)
      let current = Summary(
        day: "2026-12-28", zone: "America/New_York",
        asOf: instant.ISO8601Format(.init(includingFractionalSeconds: true)), calories: 0,
        protein: 0,
        goals: Goals(calories: 2000, protein: 0), hasEntries: true)
      let h = Header(current, date: instant, rows: current.metrics, widget: "test")!
      for state in ["met", "onTrack", "toGo"] {
        precondition(h.choices(.init(id: "all", state: state)).count == 12)
      }
      for key in ["slot", "empty"] {
        precondition(h.choices(.init(id: key, state: key, name: "Lunch")).count == 12)
      }
      for id in ["protein", "fiber", "calories"] {
        for state in id == "calories" ? ["near", "within", "over"] : ["behind", "onPace", "met"] {
          let choices = h.choices(.init(id: id, state: state, name: id))
          precondition(
            choices.count == 17 && choices.dropFirst().contains { $0.lowercased().contains(id) })
        }
      }
    }
    var s = day([met], calories: 0)
    let old = header(s)
    precondition(!old.subjects.contains { ["empty", "slot"].contains($0.id) })
    let selected = old.pick(keeping: nil)!
    let long = String(repeating: "W", count: 40)
    s.hasEntries = false
    s.missingSlots = ["Breakfast", long]
    precondition(header(s).subjects.map(\.id) == ["empty"])
    s.hasEntries = true
    let h = header(s)
    precondition(h.subjects.filter { $0.id == "slot" }.map(\.name) == [long])
    let slot = h.choices(h.subjects.last!)
    precondition(slot.first!.contains(long) && !slot.dropFirst().joined().contains(long))
    let noon = Header.winners(
      day([met], calories: 0), at: date, widget: "Today", selected: [], capacity: 2, previous: [])
    let later = Header.winners(
      s, at: date.addingTimeInterval(300), widget: "Today", selected: [], capacity: 2,
      previous: noon)
    precondition(noon == later && noon[1] == old.token(selected))
    let kept = h.pick(keeping: old.token(selected))!
    precondition(selected.id == kept.id && h.choices(kept) == old.choices(selected))
    precondition(h.choices(kept) == header(s).choices(kept))
    precondition(Header.spoken("Hello!", details: "Pace", privateData: false) == "Hello! Pace")
    precondition(Header.spoken(long, details: "Pace", privateData: true) == "Today")
    precondition(Header.spoken(nil, details: "Pace", privateData: false) == "Pace")
    struct Legacy: Decodable {
      let day, zone, asOf: String
      let calories: Int
      let protein: Double
      let goals: Goals?
      let targets: [DailyTarget]?
    }
    let legacy = try JSONDecoder().decode(Legacy.self, from: JSONEncoder().encode(s))
    precondition(legacy.day == s.day && legacy.targets?.first?.key == "fiber")
    let watch = try JSONDecoder().decode(Summary.self, from: Data(s.watchJSON.utf8))
    precondition(watch.missingSlots == nil && watch.hasEntries == nil && watch.calories == 0)
    precondition(header(watch).subjects.allSatisfy { !["slot", "empty"].contains($0.id) })
    for delta in [3300.0, 86400.0] {
      precondition(
        Header(s, date: date.addingTimeInterval(delta), rows: s.metrics, widget: "Today") == nil)
    }
    let blank = Summary(day: s.day, zone: s.zone, asOf: now, calories: 0, protein: 0, goals: nil)
    precondition(Header(blank, date: date, rows: s.metrics, widget: "Today") == nil)
    print("Widget headers follow diary time, access, visibility and reminder rules")
  }
}
