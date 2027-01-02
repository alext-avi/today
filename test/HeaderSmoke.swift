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
    // A day at a New York hour, and what 64 widgets would say then.
    func at(
      _ hour: Int, _ calories: Int, _ goals: [DailyTarget], direction: String = "max",
      slot: String? = nil
    ) -> (Summary, Date) {
      let instant = date.addingTimeInterval(Double(hour - 12) * 3600)
      return (Summary(
        day: "2026-12-28", zone: "America/New_York",
        asOf: instant.ISO8601Format(.init(includingFractionalSeconds: true)), calories: calories,
        protein: 0, goals: Goals(calories: 2000, protein: 0, calorieDirection: direction),
        targets: goals, hasEntries: true, missingSlots: slot.map { [$0] }), instant)
    }
    func target(_ key: String, _ total: Double, _ amount: Double, _ direction: String = "min",
      unknown: Int = 0) -> DailyTarget {
      DailyTarget(
        key: key, direction: direction, amount: amount, total: total, unknown: unknown, pinned: true)
    }
    func heads(_ s: (Summary, Date), _ widget: String = "Today") -> Header {
      Header(s.0, date: s.1, rows: s.0.metrics, widget: widget, selected: [])!
    }
    func told(_ s: (Summary, Date), after previous: (Summary, Date)? = nil) -> Set<String> {
      Set((0..<64).map { i in
        let h = heads(s, String(i))
        let kept = previous.flatMap { heads($0, String(i)).pick(keeping: nil) }.map(h.token)
        let winner = h.pick(keeping: kept)
        return winner.map { ([$0.id + " " + $0.state] + ($0.partner.map { [$0.id + " " + $0.state] } ?? []))
          .joined(separator: ", ") } ?? ""
      })
    }
    // A made-up morning: calories and protein are routine, and fiber is the story.
    let fiberStart = at(9, 400, [target("protein", 25, 200), target("fiber", 27, 45)])
    precondition(told(fiberStart) == ["fiber standout"])
    let early = heads(fiberStart)
    precondition(early.choices(early.subjects[0]).contains { $0.hasPrefix("Half your fiber") })
    // By noon that is no longer "before lunch".
    let noonStart = heads(at(12, 400, [target("fiber", 27, 45)]))
    precondition(!noonStart.choices(noonStart.subjects[0]).contains { $0.contains("Half") })
    // An ordinary day, a small start and a slow morning all say nothing.
    precondition(told(at(9, 300, [target("protein", 25, 200), target("fiber", 8, 45)])) == [""])
    precondition(told(at(9, 100, [target("fiber", 22, 45)])) == [""])
    precondition(told(at(11, 900, [target("protein", 10, 200)])) == [""])
    precondition(told(at(15, 1000, [target("protein", 90, 200), target("sugar", 10, 50, "max")])) == [""])
    // A total may be higher than it looks. That is no gap and no room.
    precondition(told(at(18, 1000, [target("protein", 20, 200, unknown: 1)])) == [""])
    precondition(told(at(18, 1000, [target("sugar", 45, 50, "max", unknown: 1)])) == [""])
    // Without a win, a real gap, a limit or a missing meal is worth a line.
    let gap = at(18, 1300, [target("protein", 60, 200), target("fiber", 30, 45)])
    precondition(told(gap) == ["protein behind"])
    for (calories, state) in [(1600, ""), (1700, "calories near"), (1999, "calories near"),
      (2000, "calories at"), (2300, "calories over")] {
      precondition(told(at(18, calories, [target("sugar", 10, 50, "max")])) == [state])
    }
    precondition(told(at(14, 600, [], slot: "Lunch")) == ["slot slot"])
    // A win comes first whatever else is going on, and can share the line with it.
    precondition(told(at(14, 2100, [target("protein", 60, 200), target("fiber", 46, 45)], slot: "Lunch"))
      == ["fiber met", "fiber met, protein behind", "calories over, fiber met"])
    precondition(told(at(14, 600, [target("protein", 20, 200), target("fiber", 30, 45)], slot: "Lunch"))
      == ["fiber standout"])
    precondition(told(at(18, 1300, [target("protein", 200, 200), target("fiber", 46, 45)]))
      == ["protein met", "fiber met", "all met", "fiber met, protein met"])
    precondition(told(at(18, 1300, [], direction: "min")) == [""])
    precondition(told(at(18, 2000, [], direction: "min")) == ["calories met", "all met"])
    // Something better takes the turn. Something as good doesn't.
    precondition(told(at(18, 1300, gap.0.targets! + [target("iron", 18, 18)], slot: "Dinner"), after: gap)
      == ["iron met", "iron met, protein behind"])
    precondition(told(at(9, 1750, [target("fiber", 45, 45)]), after: at(9, 1750, [])) ==
      ["fiber met", "all met"])
    let strong = at(18, 400, [target("iron", 12, 18), target("sugar", 45, 50, "max")])
    precondition(told(strong, after: at(18, 400, [target("sugar", 45, 50, "max")])) == ["iron standout"])
    precondition(told(at(18, 1750, gap.0.targets!, slot: "Dinner"), after: gap) == ["protein behind"])
    // A little noise around a mark neither takes a turn nor gives one.
    for (strong, slipping, story) in [
      (at(9, 400, [target("fiber", 27, 45)]), at(9, 900, [target("fiber", 27, 45)]), "fiber standout"),
      (gap, at(18, 1000, [target("protein", 70, 200)]), "protein behind"),
      (at(18, 1700, []), at(18, 1650, []), "calories near"),
    ] {
      precondition(told(slipping) == [""] && told(slipping, after: strong) == [story])
    }
    precondition(told(at(9, 1100, [target("fiber", 27, 45)]), after: fiberStart) == [""])
    precondition(told(at(15, 1500, [target("protein", 120, 200)]),
      after: at(13, 600, [target("protein", 120, 200)])) == [""])
    // One that only just slipped doesn't keep others from their turn either.
    let fading = target("fiber", 27, 45)
    precondition(told(at(14, 900, [fading], slot: "Lunch")) == ["slot slot"])
    precondition(told(at(18, 1000, [target("protein", 70, 200), target("iron", 18, 18)])) == ["iron met"])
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
    precondition(group(day([met, onPace])) == nil)
    precondition(group(day([])) == nil)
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
    precondition(withoutSelection.subjects.isEmpty)
    let hidden = header(pairDay, 0)
    // Every line naming both goals comes first, then those of a goal the widget shows.
    func afterPair(_ h: Header) -> [String] {
      let choices = h.choices(h.pairs[0])
      let both = choices.prefix {
        $0.lowercased().contains("fiber") && $0.lowercased().contains("protein")
      }
      precondition(both.count == 4)
      return Array(choices.dropFirst(both.count))
    }
    precondition(hidden.choices(hidden.pairs[0]).first == pairHeader.choices(pair).first)
    // Too wide a pair gives way to its win, which has to be named without a row for it.
    for (h, named) in [(hidden, true), (header(pairDay, 1), false)] {
      let win = h.subjects.first { $0.id == "fiber" }!
      precondition(afterPair(h) == h.choices(win) && h.choices(win).contains("Fiber met"))
      precondition(h.choices(win).map { $0.lowercased() }.allSatisfy {
        $0.contains("fiber") || $0.contains("protein")
      } == named)
    }
    let smallWin = header(day([goal("protein", 90), met], calories: 2100), 1)
    let smallLines = smallWin.choices(smallWin.pairs[0])
    precondition(smallLines.firstIndex(of: "Fiber met")! < smallLines.firstIndex(of: "One day of many")!)
    // The name of a goal without a row can be too wide. Then the best visible one follows.
    let wide = at(18, 800, [target("protein", 20, 200), target("carbohydrate", 180, 250)], slot: "Dinner")
    let wideHeader = Header(wide.0, date: wide.1, rows: wide.0.shown([], limit: 1).rows,
      widget: "Today", selected: [])!
    let carbs = wideHeader.pick(keeping: nil)!
    precondition(carbs.id == "carbohydrate" && carbs.hidden)
    precondition(wideHeader.choices(carbs).contains("Chicken on alert"))
    // Another win without a row still comes before a visible gap.
    let two = at(18, 800, wide.0.targets! + [target("iron", 13, 18)])
    let twoHeader = Header(two.0, date: two.1, rows: two.0.shown([], limit: 1).rows,
      widget: "Today", selected: [])!
    let wideLines = twoHeader.choices(twoHeader.subjects.first { $0.id == "carbohydrate" }!)
    precondition(wideLines.firstIndex(of: "Iron: way ahead")! < wideLines.firstIndex(of: "Chicken on alert")!)
    // Any number of pairs gets at most half of the turns, and each one some.
    let many = day([met, behind, goal("iron", 100), goal("fat", 100), goal("sugar", 10)])
    let wins = (0..<256).map { header(many, 5, "draw-\($0)").pick(keeping: nil)! }
    precondition((96...160).contains(wins.filter { $0.partner != nil }.count))
    precondition(Set(header(many).pairs.map(\.identity)).isSubset(of: wins.map(\.identity)))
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
    // 99.7 g shows as 100, but there is still room.
    for (total, state) in [(99.7, "near"), (100, "at"), (100.3, "over")] {
      precondition(header(day([goal("fat", total, "max")])).subjects.first { $0.id == "fat" }?.state == state)
    }
    let mixed = header(
      day([met, onPace, behind, incomplete, goal("fat", 101, "max"), goal("vitaminD", 95)],
        calories: 1000), 6)
    precondition(mixed.subjects.map(\.state) == ["met", "behind", "over", "standout"])
    precondition(mixed.subjects.last?.name == "vitamin D")
    for subject in mixed.subjects {
      let choices = mixed.choices(subject)
      precondition(!choices.isEmpty && !choices.joined().contains("{goal}"))
    }
    // Both of these round to 1 g, but it is less than half the limit.
    let small = DailyTarget(
      key: "fat", direction: "max", amount: 1.4, total: 0.6, unknown: 0, pinned: true)
    precondition(header(day([small], calories: 200)).subjects.isEmpty)
    // Water before anything else: nothing to praise, nothing to chase.
    var water = day([goal("protein", 0)], calories: 0)
    water.hasEntries = true
    precondition(header(water).subjects.isEmpty)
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
        goals: Goals(calories: 2000, protein: 0, calorieDirection: "min"), targets: [met],
        hasEntries: true)
      let h = Header(current, date: instant, rows: current.metrics, widget: "test", selected: [])!
      periods.insert(h.token(h.subjects[0]))
      // Every line of a group has its turn before the next group starts.
      func check(_ id: String, _ state: String, _ groups: [[[String]]]) {
        var rest = h.choices(.init(id: id, state: state, name: id == "slot" ? "{slot}" : "{goal}"))[...]
        for paths in groups {
          for size in ["long", "short", "fallback"] {
            let expected = paths.flatMap {
              (lines($0)[size] ?? [])
                + (size == "long" && period == "morning" ? lines($0)["morning"] ?? [] : [])
            }
            precondition(rest.prefix(expected.count).sorted() == expected.sorted())
            rest = rest.dropFirst(expected.count)
          }
        }
        precondition(rest.isEmpty)
      }
      check("all", "met", [[["all", "met"]]])
      for id in ["empty", "slot"] { check(id, id, [[[id, "any"], [id, period]]]) }
      for state in ["near", "at", "over", "behind", "standout", "met"] {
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
    precondition(Set(winners) == ["fiber", "all"])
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
      for state in ["near", "at", "over", "behind", "standout", "met"] {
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
    // At noon 240 kcal is a little behind a 2000 kcal minimum. Half an hour later the
    // marker has moved far enough ahead to say so.
    func minimum(_ calories: Int, _ targets: [DailyTarget] = []) -> Summary {
      Summary(day: s.day, zone: s.zone, asOf: now, calories: calories, protein: 0,
        goals: Goals(calories: 2000, protein: 0, calorieDirection: "min"), targets: targets)
    }
    let passing = date.addingTimeInterval(1800)
    let restored = date.addingTimeInterval(2400)
    let progress = HeaderPlan(dates: [date, passing], summary: minimum(240),
      widget: "Today", selected: [], capacity: 1, previous: nil)
    precondition(progress.picks(at: date) == ["", ""] && progress.picks(at: passing)[1] != "")
    let resumed = HeaderPlan(dates: [restored], summary: minimum(400),
      widget: "Today", selected: [], capacity: 1, previous: progress)
    precondition(resumed.picks(at: restored) == progress.picks(at: passing))
    // A goal that remains eligible must win even if a fresh draw would change.
    let pressed = minimum(240, [goal("fat", 101, "max")])
    let steady = (0..<100).map { String($0) }.first {
      Header(pressed, date: passing, rows: pressed.metrics, widget: $0, selected: [])!
        .pick(keeping: nil)?.id == "calories"
    }!
    let timeline = HeaderPlan(dates: [date, passing], summary: pressed,
      widget: steady, selected: [], capacity: 1, previous: nil)
    precondition(timeline.picks(at: date)[1] != "")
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
