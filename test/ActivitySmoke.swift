import Foundation

// Compiled with DayActivity.swift. Checks what the phone counts, without Apple Health.
@main struct ActivitySmoke {
  static func main() {
    let midnight = Date(timeIntervalSince1970: 1_777_852_800)
    let day = DateInterval(start: midnight, duration: 20 * 3600)
    func span(_ from: Double, _ to: Double) -> DateInterval {
      DateInterval(start: midnight + from * 3600, end: midnight + to * 3600)
    }
    func workout(_ from: Double, _ to: Double, _ kcal: Double?, distance: Bool = true) -> DayWorkout
    {
      DayWorkout(span: span(from, to), kcal: kcal, distance: distance)
    }
    // `training` is the part of `other` from workouts without distance.
    func expect(
      _ got: [String: Double]?, _ moving: Double, _ other: Double, _ training: Double,
      _ rule: String
    ) {
      precondition(
        got == ["moving": moving, "other": other, "training": training],
        rule + ": \(String(describing: got))")
    }

    precondition(
      covered([span(9, 10), span(7, 8), span(7.5, 8.5)], in: day) == [span(7, 8.5), span(9, 10)],
      "the same run recorded twice is one stretch")
    precondition(
      covered([span(-1, 1), span(19, 21), span(22, 23)], in: day) == [span(0, 1), span(19, 20)],
      "only the part inside the day")

    func steps(_ parts: (Double, Double, Double)...) -> [(span: DateInterval, kcal: Double)] {
      parts.map { (span($0.0, $0.1), $0.2) }
    }
    let run = workout(7, 8, 600)
    let lift = workout(17, 18, 200, distance: false)
    func check(
      _ energy: [(span: DateInterval, kcal: Double)], _ workouts: [DayWorkout], _ moving: Double,
      _ other: Double, _ rule: String, training: Double = 0
    ) {
      expect(
        dayActivity(energy: energy, workouts: workouts, day: day), moving, other, training, rule)
    }

    let all = steps((6, 7, 100), (7, 8, 600), (17, 18, 200))
    check(all, [run, lift], 600, 300, "a run comes out of the day's total", training: 200)
    check(all, [], 0, 900, "energy alone")
    check(steps((7, 7.5, 300), (7.5, 8.5, 100)), [run], 350, 50, "a step half inside a run is shared")
    check(steps((7, 8, 600)), [run, workout(7, 8, 590)], 600, 0, "the same run twice counts once")

    check(
      steps((6, 7, 100)), [run, lift], 600, 300, "a workout can arrive before its energy does",
      training: 200)
    check(
      steps((7, 7.25, 50)), [run], 500, 0, "a run whose energy is still arriving keeps the rest")
    check(
      steps((7, 7.25, 300), (7.5, 8, 300)), [run], 600, 0, "a gap in a measured run adds nothing")
    check(
      steps((7, 8, 600)), [run, workout(7.5, 8, 250)], 600, 0,
      "a second recording adds nothing to measured energy")
    check([], [lift, run], 600, 200, "workouts alone", training: 200)
    check([], [run, workout(7.5, 8.5, 500)], 850, 0, "only the part that doesn't overlap is added")
    check(
      [], [workout(6.5, 7.25, 90, distance: false), run], 600, 60,
      "a run isn't lost to a workout that overlaps it", training: 60)
    let yoga = workout(17.5, 18.5, 100, distance: false)
    check(all, [lift, yoga], 0, 900, "overlapping workouts count once", training: 200)
    check(
      steps((7, 8, 600)), [run, workout(7, 8, 500, distance: false)], 600, 0,
      "a workout during a run is the run's")
    check(
      steps((17, 17.5, 80), (17.5, 18.5, 40)), [lift], 0, 120,
      "a step half inside a strength workout is shared", training: 100)
    let second = workout(7, 8, 400)
    check([], [run, second], 600, 0, "two recordings with the same start count the larger")
    check([], [second, run], 600, 0, "whichever Health lists first")
    let longer = workout(7, 9, 600)
    check([], [run, longer], 600, 0, "with the same calories, the longer one counts")
    check([], [longer, run], 600, 0, "in either order")
    check([], [workout(-1, 1, 400)], 200, 0, "a workout across midnight is shared between days")
    check(
      steps((-0.5, 0, 500), (0, 1 / 6, 100)), [workout(-0.5, 0.5, 600)], 100, 0,
      "energy from before midnight belongs to that day, and isn't counted again")
    check(
      steps((-0.5, 0, 300), (0, 1 / 6, 100)), [workout(-0.5, 0.5, 600)], 300, 0,
      "a run across midnight keeps what is still arriving")
    check([], [workout(5, 6, nil), run], 600, 0, "unreadable calories are left out")

    precondition(
      dayActivity(energy: [], workouts: [workout(5, 6, nil)], day: day) == nil,
      "nothing readable is not zero")
    precondition(dayActivity(energy: [], workouts: [], day: day) == nil, "no data is not zero")

    var plan = HourlyPlan(
      id: "", zone: "America/New_York", share: ["moving": 0.9, "other": 0.5])
    let read = ["moving": 600.4, "other": 200.0]
    let both = ["moving": 600, "other": 200]
    precondition(plan.today(midnight) == "2026-05-03", "the diary's day, not the phone's")
    precondition(plan.toSend(read, on: "2026-05-04") == both, "nothing sent yet")
    precondition(plan.toSend(nil, on: "2026-05-04") == .none, "nothing to withdraw")
    (plan.day, plan.sent) = ("2026-05-04", ["moving": 600, "other": 150])
    precondition(plan.toSend(read, on: "2026-05-04") == nil, "25 kcal that count stay quiet")
    precondition(plan.toSend(nil, on: "2026-05-04") == .some(nil), "a deleted workout is withdrawn")
    precondition(plan.toSend(nil, on: "2026-05-05") == .none, "yesterday's stays")
    plan.sent = nil
    precondition(
      plan.toSend(nil, on: "2026-05-04") == .some(nil), "a send without an answer is withdrawn too")
    precondition(plan.toSend(read, on: "2026-05-04") == both, "and sent again")
    plan.sent = ["moving": 600, "other": 150]
    plan.share = ["moving": 1, "other": 0.6]
    precondition(plan.toSend(read, on: "2026-05-04") == both, "30 that count are sent")
    (plan.share, plan.sent) = (["moving": 0.9, "other": 0.5], ["moving": 560, "other": 200])
    precondition(plan.toSend(read, on: "2026-05-04") == both, "36 from a workout are sent")
    plan.at = midnight
    let soon = midnight + 9 * 60
    precondition(
      plan.toSend(read, on: "2026-05-04", now: soon) == nil, "36 wait ten minutes after a send")
    precondition(
      plan.toSend(["moving": 672, "other": 200], on: "2026-05-04", now: soon) != nil,
      "100 don't wait")
    precondition(
      plan.toSend(read, on: "2026-05-04", now: midnight + 600) == both, "sent after ten minutes")
    precondition(
      plan.toSend(["moving": 0, "other": 10], on: "2026-05-05") == ["moving": 0, "other": 10],
      "a new day starts over")
    plan = HourlyPlan(id: "", zone: "UTC", share: ["moving": 0.9, "other": 0.5])
    (plan.day, plan.sent) = ("2026-05-04", ["moving": 0, "other": 300, "training": 0])
    let lifted = ["moving": 0.0, "other": 300.0, "training": 200.0]
    precondition(
      plan.toSend(lifted, on: "2026-05-04") != nil, "a workout after its energy changes the split")
    plan.sent = ["moving": 0, "other": 300, "training": 150]
    precondition(plan.toSend(lifted, on: "2026-05-04") == nil, "25 kcal of split stay quiet")
    plan.sent = ["moving": 0, "other": 300]
    precondition(
      plan.toSend(lifted, on: "2026-05-04") != nil, "what an earlier version sent had no split")
    print("Activity counting passed")
  }
}
