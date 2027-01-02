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
      Header(s, date: date, rows: s.shown([], limit: limit).rows, widget: widget, selected: [])!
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
    // A template binds its roles by state, independent of target order.
    let pairDay = day([met, behind])
    let matched = (0..<256).compactMap { i -> String? in
      let h = header(pairDay, 5, "two-\(i)")
      return h.pick(keeping: nil).flatMap { h.choices($0).first }
    }
    // The line written for this very pair comes before the ones for any pair.
    precondition(matched.contains("Fiber met. Paging the protein department"))
    precondition(!matched.contains { $0.hasPrefix("Fiber done.") })
    let pairHeader = header(pairDay)
    let pair = pairHeader.pairs.first!
    let keptPair = pairHeader.token(pair)
    let swapped = header(day([goal("fiber", 10), goal("protein", 100)]))
    precondition(swapped.pairs.first?.id == "protein" && swapped.pairs.first?.partner?.id == "fiber")
    precondition(swapped.pick(keeping: keptPair)?.identity != pair.identity)
    let extra = header(day([goal("iron", 100), behind, met]))
    precondition(extra.pick(keeping: keptPair)?.identity == pair.identity)
    precondition(extra.pairs.count == 3)
    precondition(extra.pairs.allSatisfy { $0.partner?.id != $0.id })
    precondition(extra.pairs.filter { $0.partner?.state == "met" }.count == 1)
    let custom = Header(pairDay, date: date, rows: pairDay.shown(["protein"], limit: 1).rows,
      widget: "custom", selected: ["protein"])!
    precondition(custom.pairs.isEmpty)
    let unrestricted = header(pairDay, 1, "custom")
    let unchosenToken = unrestricted.token(unrestricted.pairs[0])
    let customTokens = Header.winners(pairDay, at: date, widget: "custom", selected: ["protein"],
      capacity: 1, previous: [unchosenToken, unchosenToken])
    precondition(customTokens[1] == custom.token(custom.pick(keeping: nil)!))
    let unpinned = day([goal("protein", 20, pinned: false), met, goal("iron", 0)])
    let withoutSelection = Header(unpinned, date: date,
      rows: unpinned.shown(["protein"], limit: 2).rows, widget: "custom", selected: ["protein"])!
    precondition(withoutSelection.pairs.isEmpty)
    precondition(withoutSelection.subjects.map(\.id) == ["calories"])
    let hidden = header(pairDay, 0)
    // Every line naming both goals comes first, then those of a goal the widget shows.
    func afterPair(_ h: Header) -> [String] {
      let choices = h.choices(h.pairs[0])
      let both = choices.prefix {
        $0.lowercased().contains("fiber") && $0.lowercased().contains("protein")
      }
      precondition(both.count == 5)
      return Array(choices.dropFirst(both.count))
    }
    precondition(hidden.choices(hidden.pairs[0]).first == pairHeader.choices(pair).first)
    precondition(afterPair(hidden) == hidden.choices(hidden.subjects[0]))
    let visible = header(pairDay, 1)
    precondition(afterPair(visible) ==
      visible.choices(visible.subjects.first { $0.id == "fiber" }!))
    var due = pairDay
    due.hasEntries = true
    due.missingSlots = ["Lunch"]
    var many = day([met, behind, goal("iron", 100), goal("fat", 100), goal("sugar", 10)])
    many.hasEntries = true
    many.missingSlots = ["Lunch"]
    var noPairs = day([behind, goal("iron", 50)])
    noPairs.hasEntries = true
    noPairs.missingSlots = ["Lunch"]
    var wins = Set<String>()
    for index in 0..<256 {
      let widget = "draw-\(index)"
      let allMet = header(day([met, goal("iron", 100)]), 0, widget)
      let allOnPace = header(day([met, onPace]), 0, widget)
      precondition(!allMet.pairs.isEmpty && allOnPace.pairs.isEmpty)
      precondition((allMet.pick(keeping: nil)?.id == "all") ==
        (allOnPace.pick(keeping: nil)?.id == "all"))
      let before = header(pairDay, 0, widget)
      let after = header(due, 0, widget)
      precondition(before.choices(before.pairs[0]) == after.choices(after.pairs[0]))
      let crowded = header(many, 0, widget)
      let winner = crowded.pick(keeping: nil)!
      wins.insert(winner.identity)
      let baseline = header(noPairs, 0, widget).pick(keeping: nil)!
      precondition((winner.id == "slot") == (baseline.id == "slot"))
      // The same number of visible single subjects, regardless of pair count.
      precondition((winner.partner != nil) == (after.pick(keeping: nil)?.partner != nil))
    }
    precondition(wins.contains("slot"))
    precondition(Set(header(many, 0).pairs.map(\.identity)).isSubset(of: wins))
    let over = header(day([met], calories: 2100))
    let overLine = over.choices(over.pairs[0])[0].lowercased()
    precondition(overLine.contains("calories") && overLine.contains("fiber") && overLine.contains("over"))
    let vitamins = header(day([goal("vitaminD", 100), goal("iron", 0)]))
    let vitaminLine = vitamins.choices(vitamins.pairs[0])[0]
    precondition(vitaminLine.contains("itamin D") && vitaminLine.lowercased().contains("iron"))
    precondition(header(day([met, goal("iron", 0, pinned: false)])).pairs.isEmpty)
    precondition(header(day([met, goal("iron", 0, unknown: 1)])).pairs.isEmpty)
    var emptyDay = pairDay
    emptyDay.hasEntries = false
    precondition(header(emptyDay).pairs.isEmpty)
    let uncertain = day([met, goal("sodium", 90, "max", unknown: 1)])
    precondition(group(uncertain) == nil)
    precondition(!header(uncertain).subjects.contains { $0.id == "sodium" })
    precondition(header(day([goal("fat", 99.7, "max")])).subjects.last { $0.id == "fat" }!.state == "at")
    let mixed = header(
      day([met, onPace, behind, incomplete, goal("fat", 101, "max"), goal("vitaminD", 5, "max")]), 6
    )
    precondition(
      mixed.subjects.map(\.state) == ["ahead", "met", "onPace", "behind", "over", "within"])
    precondition(mixed.subjects.last?.name == "vitamin D")
    for subject in mixed.subjects {
      let choices = mixed.choices(subject)
      precondition(!choices.isEmpty && !choices.joined().contains("{goal}"))
    }
    // "Nearing" is three different things to say.
    for (calories, state) in [(1300, "ahead"), (1600, "near"), (1999, "near"), (2000, "at")] {
      precondition(header(day([], calories: calories)).subjects[0].state == state)
    }
    // Both of these round to 1 g, but it is less than half the limit.
    let small = DailyTarget(
      key: "fat", direction: "max", amount: 1.4, total: 0.6, unknown: 0, pinned: true)
    precondition(header(day([small], calories: 200)).subjects.last { $0.id == "fat" }!.state == "ahead")
    var water = day([goal("protein", 0)], calories: 0)
    water.hasEntries = true
    precondition(group(water) == "toGo")
    precondition(header(water).subjects.first { $0.id == "protein" }?.state == "behind")
    let catalog = try JSONSerialization.jsonObject(with: Data(widgetLines.utf8))
    func lines(_ path: [String]) -> [String: [String]] {
      path.reduce(catalog as Any?) { ($0 as? [String: Any])?[$1] } as? [String: [String]] ?? [:]
    }
    var periods = Set<String>()
    for (hour, period) in [(11, "morning"), (12, "afternoon"), (17, "evening")] {
      let instant = date.addingTimeInterval(Double(hour - 12) * 3600)
      let current = Summary(
        day: "2026-12-28", zone: "America/New_York",
        asOf: instant.ISO8601Format(.init(includingFractionalSeconds: true)), calories: 0,
        protein: 0,
        goals: Goals(calories: 2000, protein: 0), hasEntries: true)
      let h = Header(current, date: instant, rows: current.metrics, widget: "test", selected: [])!
      periods.insert(h.token(h.subjects[0]))
      // Every line of a group has its turn before the next group starts.
      func check(_ id: String, _ state: String, _ groups: [[[String]]]) {
        var rest = h.choices(.init(id: id, state: state, name: id == "slot" ? "{slot}" : "{goal}"))[...]
        for paths in groups {
          for size in ["long", "short", "fallback"] {
            let expected = paths.flatMap { lines($0)[size] ?? [] }
            precondition(rest.prefix(expected.count).sorted() == expected.sorted())
            rest = rest.dropFirst(expected.count)
          }
        }
        precondition(rest.isEmpty)
      }
      for state in ["met", "onTrack", "toGo"] { check("all", state, [[["all", state]]]) }
      for id in ["empty", "slot"] { check(id, id, [[[id, "any"], [id, period]]]) }
      for state in ["within", "ahead", "near", "at", "over", "behind", "onPace", "met"] {
        for id in ["calories", "protein", "fiber", "sodium", "fat"] {
          check(id, state, [[["goals", id, state]], [["goals", "any", state]]])
        }
      }
      let start = instant.addingTimeInterval(-420)
      let midnight = current.calendar.startOfDay(for: instant).addingTimeInterval(86400)
      let dates = HeaderPlan.dates(from: start, calendar: current.calendar, until: midnight)
      precondition(dates == Set(dates).sorted() && dates.first == start)
      if hour != 11 { precondition(dates.contains(instant)) }
      precondition(HeaderPlan.dates(from: midnight.addingTimeInterval(-300),
        calendar: current.calendar, until: midnight).count == 1)
    }
    precondition(periods.count == 3)
    let winners = (0..<128).map { i in header(day([met]), 5, String(i)).pick(keeping: nil)!.id }
    precondition(Set(winners) == Set(header(day([met])).subjects.map(\.id)))
    let days = (0..<32).map { i -> String in
      let instant = date.addingTimeInterval(Double(i) * 86400)
      let stamp = instant.ISO8601Format(.init(includingFractionalSeconds: true))
      let current = Summary(day: String(stamp.prefix(10)), zone: "UTC", asOf: stamp,
        calories: 10, protein: 0, goals: Goals(calories: 2000, protein: 0), targets: [met])
      return Header(current, date: instant, rows: current.metrics, widget: "same", selected: [])!.pick(keeping: nil)!.id
    }
    precondition(Set(days).count > 1)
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
    // No line has room for a 40-letter name. A shorter name comes before the unnamed one.
    precondition(h.choices(h.subjects.last!) == ["Meal to log?"])
    let named = h.choices(.init(id: "slot", state: "slot", name: "Lunch"))
    precondition(named.suffix(2) == ["Log Lunch?", "Meal to log?"])
    precondition(named.dropLast().allSatisfy { $0.contains("Lunch") })
    // Nothing to say is fine, and long names never push a line past its limit.
    precondition(h.choices(.init(id: "iron", state: "unknown", name: "iron")).isEmpty)
    for key in NutrientKey.allCases {
      for state in ["within", "ahead", "near", "at", "over", "behind", "onPace", "met"] {
        let choices = h.choices(.init(id: key.rawValue, state: state, name: key.label.lowercased()))
        precondition(!choices.isEmpty && choices.allSatisfy { $0.count <= 40 })
      }
    }
    let noon = Header.winners(
      day([met], calories: 0), at: date, widget: "Today", selected: [], capacity: 2, previous: [])
    let later = Header.winners(
      s, at: date.addingTimeInterval(300), widget: "Today", selected: [], capacity: 2,
      previous: noon)
    precondition(noon == later && noon[1] == old.token(selected))
    let plan = HeaderPlan(dates: [date], summary: day([met], calories: 0),
      widget: "Today", selected: [], capacity: 2, previous: nil)
    let saved = try JSONDecoder().decode(HeaderPlan.self, from: JSONEncoder().encode(plan))
    let refresh = date.addingTimeInterval(300)
    let snapshot = HeaderPlan(dates: [refresh], summary: s, widget: "Today", selected: [],
      capacity: 2, previous: saved)
    precondition(snapshot.picks(at: refresh) == noon)
    let offline = date.addingTimeInterval(3300)
    let stale = HeaderPlan(dates: [offline], summary: s, widget: "Today", selected: [],
      capacity: 2, previous: saved)
    precondition(stale.picks(at: offline) == noon)
    // At noon 640 kcal is ahead of a 2000 kcal minimum. Half an hour
    // later the marker has passed it and the group is no longer on track.
    func minimum(_ calories: Int) -> Summary {
      Summary(day: s.day, zone: s.zone, asOf: now, calories: calories, protein: 0,
        goals: Goals(calories: 2000, protein: 0, calorieDirection: "min"), targets: [met])
    }
    let passing = date.addingTimeInterval(1800)
    let restored = date.addingTimeInterval(2400)
    // Choose a replacement that stays eligible after the next meal. A
    // met/behind pair is no longer true when calories catch up.
    let example = (0..<100).map { String($0) }.first { widget in
      let meal = minimum(640)
      let later = Header(meal, date: passing, rows: meal.metrics, widget: widget, selected: [])!
      return header(meal, 1, widget).pick(keeping: nil)?.id == "all"
        && later.pick(keeping: nil)?.partner == nil
    }!
    let progress = HeaderPlan(dates: [date, passing], summary: minimum(640),
      widget: example, selected: [], capacity: 1, previous: nil)
    precondition(progress.picks(at: date)[1] != progress.picks(at: passing)[1])
    let resumed = HeaderPlan(dates: [restored], summary: minimum(800),
      widget: example, selected: [], capacity: 1, previous: progress)
    precondition(resumed.picks(at: restored)[1] == progress.picks(at: passing)[1])
    // A goal that remains eligible must win even if a fresh draw would change.
    let steady = (0..<100).map { String($0) }.first { widget in
      let meal = minimum(640)
      let redraw = Header(meal, date: passing, rows: meal.metrics, widget: widget, selected: [])!
      return header(meal, 1, widget).pick(keeping: nil)?.id == "fiber"
        && redraw.pick(keeping: nil)?.id == "calories"
    }!
    let timeline = HeaderPlan(dates: [date, passing], summary: minimum(640),
      widget: steady, selected: [], capacity: 1, previous: nil)
    precondition(timeline.picks(at: date)[1] == timeline.picks(at: passing)[1])
    var limited = s
    limited.missingSlots = nil
    precondition(limited.keepingReminders(from: s).missingSlots == s.missingSlots)
    precondition(limited.keepingReminders(from: s, filling: long).missingSlots == ["Breakfast"])
    for (day, zone) in [(s.day, "UTC"), ("2026-12-27", s.zone)] {
      let other = Summary(day: day, zone: zone, asOf: now, calories: 0, protein: 0, goals: nil)
      precondition(other.keepingReminders(from: s).missingSlots == nil)
    }
    let changed = Summary(day: s.day, zone: s.zone, asOf: now, calories: 200, protein: 12, goals: nil)
    precondition(changed.keepingReminders(from: s).missingSlots == nil)
    precondition(changed.keepingReminders(from: s, addedProtein: 12).missingSlots == nil)
    precondition(changed.keepingReminders(from: s, addedCalories: 200).missingSlots == nil)
    precondition(changed.keepingReminders(from: s, filling: long, addedCalories: 200,
      addedProtein: 12).missingSlots == ["Breakfast"])
    limited.missingSlots = []
    precondition(limited.keepingReminders(from: s).missingSlots == [])
    let kept = h.pick(keeping: old.token(selected))!
    precondition(selected.id == kept.id && h.choices(kept) == old.choices(selected))
    precondition(h.choices(kept) == header(s).choices(kept))
    precondition(Header.spoken("Hello!", details: "Pace", privateData: false) == "Hello! Pace")
    precondition(Header.spoken(long, details: "Pace", privateData: true) == "nackly")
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
    // Activity and Siri totals can be newer than the last slot attribution.
    func partial(_ stamp: String, _ previous: Summary) -> Summary {
      Summary(day: s.day, zone: s.zone, asOf: stamp, calories: 0, protein: 0,
        goals: s.goals, hasEntries: true).keepingReminders(from: previous)
    }
    let first = partial("2026-12-28T17:20:00.000Z", s)
    let second = partial("2026-12-28T17:50:00.000Z", first)
    func hasSlot(_ minutes: Double) -> Bool {
      Header(second, date: date.addingTimeInterval(minutes * 60),
        rows: second.metrics, widget: "Today", selected: [])!.subjects.contains { $0.id == "slot" }
    }
    precondition(!second.watchJSON.contains("remindersAsOf"))
    precondition(hasSlot(54) && !hasSlot(55))
    // A higher limit keeps the goal's turn but not the words for being exactly at it.
    var opening = Set<String>()
    for index in 0..<50 {
      let exact = header(day([], calories: 2000), 0, String(index))
      let near = header(day([], calories: 1900), 0, String(index))
      let retained = near.pick(keeping: exact.token(exact.subjects[0]))!
      precondition(retained.id == "calories" && retained.state == "near")
      opening.insert(near.choices(.init(id: "protein", state: "behind", name: "protein"))[0])
    }
    // Widgets, days and parts of the day don't all start with the same line.
    precondition(opening.count == lines(["goals", "protein", "behind"])["long"]!.count)
    let watch = try JSONDecoder().decode(Summary.self, from: Data(s.watchJSON.utf8))
    precondition(watch.missingSlots == nil && watch.hasEntries == nil && watch.calories == 0)
    precondition(header(watch).subjects.allSatisfy { !["slot", "empty"].contains($0.id) })
    for delta in [3300.0, 86400.0] {
      precondition(
        Header(s, date: date.addingTimeInterval(delta), rows: s.metrics, widget: "Today", selected: []) == nil)
    }
    let blank = Summary(day: s.day, zone: s.zone, asOf: now, calories: 0, protein: 0, goals: nil)
    precondition(Header(blank, date: date, rows: s.metrics, widget: "Today", selected: []) == nil)
    print("Widget headers follow diary time, access, visibility and reminder rules")
  }
}
