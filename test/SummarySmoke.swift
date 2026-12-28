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
    print("New accounts are asked to set goals, not refresh")
  }
}
