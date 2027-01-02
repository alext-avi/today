import Foundation
import SwiftUI

// A summary without goals must not be mistaken for one that needs a refresh.
@main
struct SummarySmoke {
  @MainActor static func main() throws {
    let suite = "today-reports-" + UUID().uuidString
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    DispatchQueue.concurrentPerform(iterations: 16) { n in
      _ = WidgetReports.save(["requestId": String(n), "at": n+1], in: UserDefaults(suiteName: suite))
    }
    let ids = (0..<16).compactMap {
      defaults.dictionary(forKey: "diag.timeline." + String($0))?["requestId"] as? String
    }
    precondition(Set(ids).count == 16, "concurrent refreshes keep distinct reports")
    let slot = WidgetReports.save(["requestId": "new", "at": 17], in: defaults)
    WidgetReports.acknowledge(slot, id: "0", in: defaults)
    precondition(defaults.dictionary(forKey: slot)?["requestId"] as? String == "new")
    WidgetReports.acknowledge(slot, id: "new", in: defaults)
    precondition(defaults.object(forKey: slot) == nil)
    let signedOut = WidgetChoices.next(["iron": "a"], signedIn: false)
    precondition(signedOut.isEmpty)
    let first = WidgetChoices(ids: WidgetChoices.next(signedOut, signedIn: true))
    let second = WidgetChoices(ids: WidgetChoices.next(signedOut, signedIn: true))
    precondition(WidgetChoices.next(first.ids, signedIn: true) == first.ids, "a refresh keeps them")
    var older = first.ids
    older["iron"] = nil
    let updated = WidgetChoices.next(older, signedIn: true)
    precondition(updated["iron"] != nil && updated["fiber"] == first.ids["fiber"], "a new nutrient")
    for key in NutrientKey.allCases {
      let id = first.ids[key.rawValue]!
      precondition(first.key(id) == key && second.key(id) == nil)
      precondition(first.key(key.rawValue) == nil && WidgetChoices(ids: [:]).key(id) == nil)
    }
    let now = ISO8601DateFormatter().date(from: "2026-12-28T17:00:00Z")!
    func summary(_ goals: String, day: String = "2026-12-28") throws -> Summary {
      let json =
        #"{"day":"\#(day)","zone":"America/New_York","asOf":"2026-12-28T17:00:00.000Z","#
        + #""calories":0,"protein":0,"targets":[],"goals":\#(goals)}"#
      return try JSONDecoder().decode(Summary.self, from: Data(json.utf8))
    }
    let new = try summary("null")
    precondition(new.needsGoals(now))
    for notice in ["Syncing…", "Couldn’t refresh. Showing last sync.", "Open nackly on iPhone to refresh."] {
      precondition(!new.needsGoals(now, refreshNotice: notice))
    }
    precondition(!new.needsGoals(now.addingTimeInterval(86400)))
    let old = try summary("null", day: "2026-12-27")
    precondition(!old.needsGoals(now))
    let ready = try summary(#"{"calories":2000,"protein":0}"#)
    precondition(!ready.needsGoals(now))
    // Only the calorie bar has an activity part, and only with activity in the goal.
    let fiber = DailyTarget(
      key: "fiber", direction: "min", amount: 30, total: 15, unknown: 0, pinned: true)
    func bar(_ goals: String, _ target: DailyTarget? = nil, marker: Double = 0) throws -> PaceBar {
      let s = try summary(goals)
      return PaceBar(
        s, target ?? s.metrics[0], marker: marker, palette: TodayPalette(name: "Coast", systemDark: false))
    }
    let active = #"{"calories":2000,"protein":0,"activity":500}"#
    let (calories, nutrient) = (try bar(active), try bar(active, fiber, marker: 0.7))
    precondition(calories.added == 0.25 && calories.tint != calories.activity)
    precondition(calories.spoken.hasSuffix(", 25 percent of the goal from activity"))
    let little = try bar(#"{"calories":2410,"protein":0,"activity":10}"#)
    precondition(little.spoken.hasSuffix(", less than 1 percent of the goal from activity"))
    precondition(nutrient.added == 0 && nutrient.fraction == 0.5)
    // Drawn without a GPU, for CI.
    func picture(_ view: some View) -> Data {
      let c = CGContext(
        data: nil, width: 100, height: 20, bitsPerComponent: 8, bytesPerRow: 400,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      ImageRenderer(content: view.frame(width: 100, height: 20)).render { _, draw in draw(c) }
      return Data(bytes: c.data!, count: 8000)
    }
    // The words that aren't drawn are still spoken.
    precondition(nutrient.spoken == "min, Behind, 15 g left. Progress 50 percent, pace 70 percent")
    let amounts = try summary(active).metrics[0].amounts
    precondition(amounts == "0 / \(2000.formatted())", "no kcal beside its name")
    precondition(fiber.amounts == "15 / 30 g")
    for (direction, total, outcome) in [
      ("min", 29.9, nil), ("min", 30, "met"), ("max", 30, nil), ("max", 30.1, "over"),
    ] as [(String, Double, String?)] {
      let t = DailyTarget(
        key: "fiber", direction: direction, amount: 30, total: total, unknown: 0, pinned: true)
      precondition(t.outcome == outcome, "\(direction) \(total)")
      let mark = outcome.map { $0 == "met" ? "✓" : "!" }
      func words(_ reasons: RedactionReasons) -> Data {
        picture(t.title(reasons).font(.system(size: 12)))
      }
      precondition((words([]) == words(.privacy)) == (outcome == nil), "the mark is drawn")
      precondition(words([]) == picture(Text("Fiber" + (mark.map { " " + $0 } ?? "")).font(.system(size: 12))))
      precondition(words(.privacy) == picture(Text("Fiber").font(.system(size: 12))), "no mark when hidden")
    }
    let off = try bar(#"{"calories":2000,"protein":0}"#)
    precondition(off.added == 0 && !off.spoken.contains("activity"))
    // With private content hidden, every bar looks the same.
    func drawn(_ bar: PaceBar, _ reasons: RedactionReasons) -> Data {
      picture(bar.environment(\.redactionReasons, reasons))
    }
    precondition(drawn(calories, []) != drawn(nutrient, []))
    precondition(drawn(calories, .privacy) == drawn(nutrient, .privacy))
    precondition(drawn(calories, .privacy) != Data(count: 8000), "the empty bar stays")
    func detail(_ goal: Double, _ total: Double, _ key: String = "protein") -> (String, String) {
      let t = DailyTarget(
        key: key, direction: "max", amount: goal, total: total, unknown: 0, pinned: true)
      return (t.amounts, t.detail(1))
    }
    precondition(detail(30, 18.462) == ("18 / 30 g", "Within · 12 g left"))
    precondition(detail(30, 18.5) == ("19 / 30 g", "Within · 11 g left"), "the amounts add up")
    precondition(detail(30, 30.2) == ("30 / 30 g", "Over · <1 g over"), "never over by 0")
    precondition(detail(30, 29.5) == ("30 / 30 g", "Nearing · <1 g left"))
    precondition(detail(10.49, 10.5) == ("11 / 10 g", "Over · <1 g over"), "not 1 over")
    precondition(quantityGap(10.1, 9.1, "g") == "1", "without the noise of decimals")
    // Multiplied, 14.5 comes out as 14.499999999999998.
    let part = 580.0 / 2000 * 50
    precondition(quantity(part, "g") == "15" && quantityGap(20, part, "g") == "5")
    precondition(quantityTotal((0.1 + 0.7) * 10, "g", unknown: 1) == "8+")
    precondition(quantityTotal(0.3, "g", unknown: 1) == "0+")
    precondition(quantityTotal(29.6, "g", unknown: 1) == "29+")
    // The Home Screen widgets draw no plus. The bar below the row speaks the unknown count.
    for (total, unknown, row, shared) in [
      (12, 0, "12 / 30 g", "12 / 30 g"), (12, 1, "12 / 30 g", "12+ / 30 g"),
      (12.9, 3, "12 / 30 g", "12+ / 30 g"), (0, 1, "0 / 30 g", "0+ / 30 g"),
    ] as [(Double, Int, String, String)] {
      let t = DailyTarget(
        key: "fiber", direction: "min", amount: 30, total: total, unknown: unknown, pinned: true)
      precondition(t.amounts(plus: false) == row && t.amounts == shared, "\(total), \(unknown)")
      let spoken = try bar(active, t, marker: 0.7).spoken
      precondition(spoken.contains(", Incomplete, \(unknown) unknown.") == (unknown > 0), spoken)
    }
    // With the phone's own decimal sign.
    let (iron, left) = (1.44.formatted(), 16.56.formatted())
    precondition(detail(18, 1.44, "iron") == ("\(iron) / 18 mg", "Within · \(left) mg left"))
    precondition(quantity(0.3, "g") == "<1" && quantity(0, "g") == "0")
    precondition(
      [18.462, 18, 0.4].map { spokenQuantity($0, "g") } == ["about 18", "18", "less than 1"])
    print("Grams are shown whole")
    func targets(_ list: [(String, Bool)]) throws -> Summary {
      let rows = list.map {
        #"{"key":"\#($0.0)","direction":"min","amount":10,"total":2,"unknown":1,"pinned":\#($0.1)}"#
      }.joined(separator: ",")
      let json =
        #"{"day":"2026-12-28","zone":"UTC","asOf":"","calories":5,"protein":2,"#
        + #""goals":{"calories":2000,"protein":0},"targets":[\#(rows)]}"#
      return try JSONDecoder().decode(Summary.self, from: Data(json.utf8))
    }
    func check(_ s: Summary, _ chosen: [String], _ limit: Int, _ rows: [String], _ hidden: Int) {
      let got = s.shown(chosen, limit: limit)
      precondition(got.rows.map(\.key) == rows && got.hidden == hidden, "\(got)")
    }
    let three = try targets([
      ("protein", true), ("iron", false), ("fiber", true), ("vitaminD", true),
    ])
    check(three, [], 1, ["calories", "protein"], 2)
    check(three, [], 2, ["calories", "protein", "fiber"], 1)
    check(three, [], 5, ["calories", "protein", "fiber", "vitaminD"], 0)
    check(three, ["vitaminD"], 1, ["calories", "vitaminD"], 0)
    check(three, ["vitaminD", "protein"], 2, ["calories", "vitaminD", "protein"], 0)
    // A widget made smaller can keep a longer choice.
    check(three, ["vitaminD", "iron", "fiber"], 1, ["calories", "vitaminD"], 1)
    check(three, [], 0, ["calories"], 3)
    // Repeats, unpinned and removed goals are skipped, and never leave it empty.
    check(three, ["fiber", "fiber", "iron", "sodium"], 2, ["calories", "fiber"], 0)
    check(three, ["iron", "sodium"], 1, ["calories", "protein"], 2)
    precondition(three.shown(["vitaminD"], limit: 1).rows[1].amounts == "2+ / 10 µg")
    // The pace VoiceOver reads in the widget header. Waking hours are 07:00 to 23:00, so half are gone at 15:00.
    let clock = ISO8601DateFormatter()
    let mid = clock.date(from: "2026-12-28T15:00:00Z")!
    func day(
      _ calories: Int, _ targets: [DailyTarget], direction: String = "max", budget: Int = 2000,
      asOf: String = "2026-12-28T15:00:00.000Z"
    ) -> Summary {
      Summary(
        day: "2026-12-28", zone: "UTC", asOf: asOf, calories: calories, protein: 0,
        goals: Goals(
          calories: budget, protein: 0, calorieDirection: direction, wake: "07:00", sleep: "23:00"),
        targets: targets)
    }
    func goal(
      _ key: String, _ direction: String, _ amount: Double, _ total: Double, unknown: Int = 0,
      pinned: Bool = true
    ) -> DailyTarget {
      DailyTarget(
        key: key, direction: direction, amount: amount, total: total, unknown: unknown,
        pinned: pinned)
    }
    func pace(_ s: Summary, _ spoken: String?, at date: Date? = nil) {
      let got = s.pace(date ?? mid)
      precondition(got == spoken, "\(got ?? "none") is not \(spoken ?? "none")")
    }
    func least(_ amount: Double, _ total: Double, unknown: Int = 0) -> [DailyTarget] {
      [goal("protein", "min", amount, total, unknown: unknown)]
    }
    func most(_ amount: Double, _ total: Double, unknown: Int = 0) -> [DailyTarget] {
      [goal("protein", "max", amount, total, unknown: unknown)]
    }
    // The ticket's example: half the calories eaten, 60 g of 140 g.
    let protein = goal("protein", "min", 140, 60)
    pace(day(1000, [protein]), "Protein pace, 10 grams behind")
    // Nutrients follow the calories eaten, not the clock: a quarter eaten with half the day gone.
    pace(day(500, [protein]), "Protein pace, 25 grams ahead")
    pace(day(500, least(140, 20)), "Protein pace, 15 grams behind")
    // Eating past the budget never asks for more than the whole goal.
    pace(day(2400, [protein]), "Protein pace, 80 grams behind")
    // Protein comes first, wherever it is in the list.
    pace(day(1000, [goal("fiber", "min", 30, 20), protein]), "Protein pace, 10 grams behind")
    // Without a pinned protein goal, it's calories, even with another nutrient pinned.
    pace(day(1200, []), "Calorie pace, 200 calories over pace")
    pace(day(1200, [goal("fiber", "min", 30, 20)]), "Calorie pace, 200 calories over pace")
    pace(
      day(1200, [goal("protein", "min", 140, 60, pinned: false)]),
      "Calorie pace, 200 calories over pace")
    // Calories follow the clock, not what was eaten.
    pace(day(700, []), "Calorie pace, 300 calories under pace")
    pace(
      day(700, []), "Calorie pace, 700 calories over pace",
      at: clock.date(from: "2026-12-28T06:00:00Z"))
    pace(day(2050, []), "Calorie pace, 50 calories over limit")
    pace(day(2001, []), "Calorie pace, 1 calorie over limit")
    pace(day(1000, []), "Calorie pace, on pace")
    pace(day(1005, []), "Calorie pace, 3 calories over pace", at: mid.addingTimeInterval(60))
    pace(day(700, [], direction: "min"), "Calorie pace, 300 calories behind")
    pace(
      day(2000, [], direction: "min"), "Calorie pace, \(quantity(1000, "kcal")) calories ahead")
    // Outside waking hours.
    pace(day(0, []), "Calorie pace, on pace", at: clock.date(from: "2026-12-28T06:00:00Z"))
    pace(
      day(1800, []), "Calorie pace, 200 calories under pace",
      at: clock.date(from: "2026-12-28T23:30:00Z"))
    // Whole grams, and one gram is singular.
    pace(day(1000, most(65, 10.1)), "Protein pace, 22 grams under pace")
    pace(day(1000, most(65, 40)), "Protein pace, 8 grams over pace")
    pace(day(1000, least(30, 12.7)), "Protein pace, 2 grams behind")
    pace(day(1000, least(30, 14)), "Protein pace, 1 gram behind")
    // Too little to say.
    pace(day(1000, least(30, 14.7)), "Protein pace, just behind")
    pace(day(1000, least(30, 15.3)), "Protein pace, on pace")
    pace(day(1000, most(30, 14.7)), "Protein pace, on pace")
    pace(day(1000, most(30, 15.3)), "Protein pace, just over pace")
    // Over the limit, the same whole grams as the row below it.
    pace(day(1000, most(65, 75.4)), "Protein pace, 10 grams over limit")
    pace(day(1000, most(65.5, 75.4)), "Protein pace, 9 grams over limit")
    pace(day(1000, most(65, 65.4)), "Protein pace, less than 1 gram over limit")
    // Once the day's calories are eaten, what's behind is also what's left.
    pace(day(2000, least(30, 18.5)), "Protein pace, 11 grams behind")
    pace(day(2000, least(30, 29.5)), "Protein pace, less than 1 gram behind")
    pace(day(2000, most(65, 40.5)), "Protein pace, 24 grams under pace")
    // Foods with unknown amounts can only raise the total. For a maximum that is bad news.
    // They round so that "up to" and "at least" stay true.
    pace(day(1000, least(30, 5, unknown: 2)), "Protein pace, up to 10 grams behind")
    pace(day(1000, least(40, 9.6, unknown: 1)), "Protein pace, up to 11 grams behind")
    pace(day(527, least(30, 7.90496, unknown: 1)), "Protein pace, up to 1 gram behind")
    pace(day(1000, least(40, 30.8, unknown: 1)), "Protein pace, at least 10 grams ahead")
    pace(day(1000, least(30, 15, unknown: 1)), "Protein pace, on pace or ahead")
    pace(day(1000, most(65, 22.1, unknown: 1)), "Protein pace, 10 grams under, 1 unknown")
    pace(day(1000, most(65, 32.13, unknown: 2)), "Protein pace, just under, 2 unknown")
    // At the maximum's pace already, with more to come.
    pace(day(1000, most(65, 32.5, unknown: 1)), "Protein pace, on pace or over")
    pace(day(1000, most(65, 32.9, unknown: 1)), "Protein pace, just over pace, 1 unknown")
    pace(day(1000, most(68, 44.6, unknown: 1)), "Protein pace, at least 10 grams over pace")
    pace(day(1000, most(65, 75.6, unknown: 1)), "Protein pace, at least 10 grams over limit")
    pace(day(1000, most(65, 65.4, unknown: 1)), "Protein pace, over limit")
    // 70.1 - 60.1 is a hair less than 10.
    pace(day(1000, most(60.1, 70.1, unknown: 1)), "Protein pace, at least 10 grams over limit")
    // 55 g of 100 g at 1,100 of 2,000 kcal is on pace, though 100 * 0.55 is a hair more than 55.
    let exact = goal("protein", "min", 100, 55)
    pace(day(1100, [exact]), "Protein pace, on pace")
    precondition(exact.state(day(1100, [exact]).proteinFraction) == "On pace")
    pace(day(1100, most(100, 55)), "Protein pace, on pace")
    // 3 * 0.6 is a hair less than 1.8.
    precondition(goal("iron", "max", 3, 1.8).state(day(1200, []).proteinFraction) == "Within")
    pace(day(0, [], budget: 0), nil)
    // No goals yet, the sample in the widget gallery, and a server that sends no targets.
    func plain(_ date: String, _ goals: Goals?, _ targets: [DailyTarget]? = nil) -> Summary {
      Summary(
        day: date, zone: "UTC", asOf: "", calories: 1000, protein: 60, goals: goals,
        targets: targets)
    }
    let goals = Goals(calories: 2000, protein: 140)
    pace(plain("2026-12-28", nil, [protein]), nil)
    pace(plain("", goals), "Protein pace, 10 grams behind")
    pace(plain("2026-12-28", goals), "Protein pace, 10 grams behind")
    // Yesterday's totals say nothing about today.
    let tomorrow = mid.addingTimeInterval(86400)
    pace(day(1000, [protein]), nil, at: tomorrow)
    // A widget refreshes about every 20 minutes. Only show the time when that stopped.
    let s = day(1000, [])
    precondition(s.staleSince(mid) == nil)
    precondition(s.staleSince(mid.addingTimeInterval(55 * 60 - 1)) == nil)
    precondition(s.staleSince(mid.addingTimeInterval(55 * 60)) == mid)
    precondition(day(1000, [], asOf: "").staleSince(mid) == nil)
    // Fresh totals can carry older reminders. Use the reminder time only for staleness.
    let later = mid.addingTimeInterval(55 * 60)
    let fresh = day(1000, [], asOf: later.ISO8601Format(.init(includingFractionalSeconds: true)))
    precondition(fresh.staleSince(later) == nil)
    precondition(fresh.staleSince(later, timestamp: s.asOf) == mid)
    // Two widgets refresh together, and a meal is logged between their requests.
    func answer(_ calories: Int, _ second: Double) -> Summary {
      day(calories, [], asOf: mid.addingTimeInterval(second).ISO8601Format(.init(includingFractionalSeconds: true)))
    }
    func saved() -> Summary? { SummaryStore(defaults: defaults).cached() }
    func save(_ s: Summary) -> Bool { SummaryStore(defaults: defaults).save(s).reload }
    defaults.removeObject(forKey: "today")
    precondition(!save(answer(500, 0)), "the first answer")
    precondition(save(answer(700, 0.2)), "the widget that drew the older totals asks again")
    precondition(saved()?.calories == 700, "a newer answer isn't dropped")
    precondition(save(answer(500, 0.1)), "the same when the newer one arrives first")
    precondition(saved()?.calories == 700, "an older answer never replaces a newer one")
    precondition(!save(answer(700, 3)), "equal totals end it")
    precondition(save(answer(800, 25)), "one widget can start well after the other")
    precondition(!save(answer(900, 85)), "a push a minute later refreshes each widget once")
    precondition(saved()?.calories == 900)
    for round in 1...500 {
      let second = 100 + Double(round)
      let pair = [answer(1, second), answer(2, second + 0.5)]
      DispatchQueue.concurrentPerform(iterations: 2) {
        _ = SummaryStore(defaults: UserDefaults(suiteName: suite)).save(pair[$0])
      }
      precondition(saved()?.calories == 2, "answers saved at the same moment leave the newest")
    }
    print("Widgets that refresh together end up with the newest totals")
    print("The widget header speaks the pace of one metric")
    print("Widgets show the chosen goals and count the hidden ones")
    print("New accounts are asked to set goals, not refresh")
  }
}
