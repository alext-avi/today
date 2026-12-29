import Foundation

struct DayWorkout {
  let span: DateInterval
  // nil when Health won't say, for example without permission.
  let kcal: Double?
  // Runs, walks, rides and the like, which count for more than the rest.
  let distance: Bool
}
// The part of each workout inside the day, with every minute once. A phone and a
// Watch, or two apps, can record the same run.
func covered(_ spans: [DateInterval], in day: DateInterval) -> [DateInterval] {
  var result = [DateInterval]()
  for span in spans.compactMap({ $0.intersection(with: day) }).sorted(by: { $0.start < $1.start })
  where span.duration > 0 {
    if let last = result.last, span.start <= last.end {
      result[result.count - 1] = DateInterval(start: last.start, end: max(last.end, span.end))
    } else {
      result.append(span)
    }
  }
  return result
}
// `energy` is all of the day's active energy, and `moving` the part of it burned during
// workouts with distance. Without any energy, use what the workouts say about themselves.
// nil means nothing could be read. iOS doesn't say whether that is a refusal.
func dayActivity(energy: Double?, moving: Double, workouts: [DayWorkout], day: DateInterval)
  -> [String: Double]?
{
  if let energy {
    let part = min(max(moving, 0), energy)
    return ["moving": part, "other": energy - part]
  }
  var sums = ["moving": 0.0, "other": 0.0]
  var end = Date.distantPast
  var found = false
  for workout in workouts.sorted(by: { $0.span.start < $1.span.start }) {
    guard let kcal = workout.kcal, workout.span.duration > 0, workout.span.start >= end,
      let today = workout.span.intersection(with: day), today.duration > 0
    else { continue }
    sums[workout.distance ? "moving" : "other"]! +=
      kcal * today.duration / workout.span.duration
    end = workout.span.end
    found = true
  }
  return found ? sums : nil
}
