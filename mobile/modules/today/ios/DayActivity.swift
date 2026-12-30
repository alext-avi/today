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
private func seconds(_ spans: [DateInterval]) -> Double { spans.reduce(0) { $0 + $1.duration } }

// `energy` is active energy in short steps, from midnight or from the start of a workout that
// crosses it. Steps during workouts with distance are moving. Minutes of a workout without
// energy, which can arrive later or never, count what the workout says about itself, up to
// its own total.
// nil means nothing could be read. iOS doesn't say whether that is a refusal.
func dayActivity(energy: [(span: DateInterval, kcal: Double)], workouts: [DayWorkout], day: DateInterval)
  -> [String: Double]?
{
  var sums = ["moving": 0.0, "other": 0.0]
  let runs = covered(workouts.filter(\.distance).map(\.span), in: day)
  for step in energy where step.span.start >= day.start {
    let part = step.kcal * seconds(covered(runs, in: step.span)) / step.span.duration
    sums["moving"]! += part
    sums["other"]! += step.kcal - part
  }
  var counted = covered(energy.map(\.span), in: day)
  // Where two workouts overlap, the one with distance keeps the time they share, then the
  // one that started first, then the larger, then the longer.
  func order(_ w: DayWorkout) -> (Int, Date, Double, TimeInterval) {
    (w.distance ? 0 : 1, w.span.start, -(w.kcal ?? 0), -w.span.duration)
  }
  for workout in workouts.sorted(by: { order($0) < order($1) }) {
    guard let kcal = workout.kcal, workout.span.duration > 0 else { continue }
    let next = covered(counted + [workout.span], in: day)
    guard !next.isEmpty else { continue }
    let rate = kcal / workout.span.duration
    let measured = energy.reduce(0) {
      $0 + $1.kcal * seconds(covered([workout.span], in: $1.span)) / $1.span.duration
    }
    // Quiet minutes in a workout that Health did measure add nothing, also when it was
    // measured before midnight.
    sums[workout.distance ? "moving" : "other"]! +=
      min(rate * (seconds(next) - seconds(counted)), max(0, kcal - measured))
    counted = next
  }
  return counted.isEmpty ? nil : sums
}
