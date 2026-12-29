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
    func expect(_ got: [String: Double]?, _ moving: Double, _ other: Double, _ rule: String) {
      precondition(got == ["moving": moving, "other": other], rule + ": \(String(describing: got))")
    }

    precondition(
      covered([span(9, 10), span(7, 8), span(7.5, 8.5)], in: day) == [span(7, 8.5), span(9, 10)],
      "the same run recorded twice is one stretch")
    precondition(
      covered([span(-1, 1), span(19, 21), span(22, 23)], in: day) == [span(0, 1), span(19, 20)],
      "only the part inside the day")

    let run = workout(7, 8, 600)
    expect(
      dayActivity(energy: 900, moving: 600, workouts: [run], day: day), 600, 300,
      "a workout comes out of the day's total")
    expect(
      dayActivity(energy: 500, moving: 510, workouts: [run], day: day), 500, 0,
      "never more than the day's total")
    expect(
      dayActivity(energy: 300, moving: 0, workouts: [], day: day), 0, 300, "energy alone")

    let lift = workout(17, 18, 200, distance: false)
    expect(
      dayActivity(energy: nil, moving: 0, workouts: [lift, run], day: day), 600, 200,
      "workouts alone")
    expect(
      dayActivity(energy: nil, moving: 0, workouts: [run, workout(7.5, 8.5, 550)], day: day), 600,
      0, "workouts that overlap count once")
    expect(
      dayActivity(energy: nil, moving: 0, workouts: [workout(-1, 1, 400)], day: day), 200, 0,
      "a workout across midnight is shared between the days")
    expect(
      dayActivity(energy: nil, moving: 0, workouts: [workout(5, 6, nil), run], day: day), 600, 0,
      "a workout without readable calories is left out")

    precondition(
      dayActivity(energy: nil, moving: 0, workouts: [workout(5, 6, nil)], day: day) == nil,
      "nothing readable is not zero")
    precondition(
      dayActivity(energy: nil, moving: 0, workouts: [], day: day) == nil, "no data is not zero")
    print("Activity counting passed")
  }
}
