import Foundation

// A summary without goals must not be mistaken for one that needs a refresh.
@main
struct SummarySmoke {
  static func main() throws {
    let now = ISO8601DateFormatter().date(from: "2026-12-28T17:00:00Z")!
    func summary(_ goals: String, day: String = "2026-12-28") throws -> Summary {
      let json =
        #"{"day":"\#(day)","zone":"America/New_York","asOf":"2026-12-28T17:00:00.000Z","#
        + #""calories":0,"protein":0,"targets":[],"goals":\#(goals)}"#
      return try JSONDecoder().decode(Summary.self, from: Data(json.utf8))
    }
    let new = try summary("null")
    precondition(new.needsGoals(now))
    for notice in ["Syncing…", "Couldn’t refresh. Showing last sync.", "Open Today on iPhone to refresh."] {
      precondition(!new.needsGoals(now, refreshNotice: notice))
    }
    precondition(!new.needsGoals(now.addingTimeInterval(86400)))
    let old = try summary("null", day: "2026-12-27")
    precondition(!old.needsGoals(now))
    let ready = try summary(#"{"calories":2000,"protein":0}"#)
    precondition(!ready.needsGoals(now))
    func detail(_ goal: Double, _ total: Double, _ key: String = "protein") -> (String, String) {
      let t = DailyTarget(
        key: key, direction: "max", amount: goal, total: total, unknown: 0, pinned: true)
      return (t.intake, t.detail(1))
    }
    precondition(detail(30, 18.462) == ("18 / 30 g", "Within · 12 g left"))
    precondition(detail(30, 18.5) == ("19 / 30 g", "Within · 11 g left"), "the amounts add up")
    precondition(detail(30, 30.2) == ("30 / 30 g", "Over · <1 g over"), "never over by 0")
    precondition(detail(30, 29.5) == ("30 / 30 g", "Nearing · <1 g left"))
    precondition(detail(10.49, 10.5) == ("11 / 10 g", "Over · <1 g over"), "not 1 over")
    precondition(quantityGap(10.1, 9.1, "g") == "1", "without the noise of decimals")
    // Multiplied, 14.5 comes out as 14.499999999999998.
    let pace = 580.0 / 2000 * 50
    precondition(quantity(pace, "g") == "15" && quantityGap(20, pace, "g") == "5")
    precondition(quantityTotal((0.1 + 0.7) * 10, "g", unknown: 1) == "8+")
    precondition(quantityTotal(0.3, "g", unknown: 1) == "0+")
    precondition(quantityTotal(29.6, "g", unknown: 1) == "29+")
    // With the phone's own decimal sign.
    let (iron, left) = (1.44.formatted(), 16.56.formatted())
    precondition(detail(18, 1.44, "iron") == ("\(iron) / 18 mg", "Within · \(left) mg left"))
    precondition(quantity(0.3, "g") == "<1" && quantity(0, "g") == "0")
    precondition(
      [18.462, 18, 0.4].map { spokenQuantity($0, "g") } == ["about 18", "18", "less than 1"])
    print("Grams are shown whole")
    print("New accounts are asked to set goals, not refresh")
  }
}
