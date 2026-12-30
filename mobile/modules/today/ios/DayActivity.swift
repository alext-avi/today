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

// `training` is the part of `other` from workouts without distance, such as strength.
// `energy` is active energy in short steps, from midnight or from the start of a workout that
// crosses it. Steps during workouts with distance are moving. Minutes of a workout without
// energy, which can arrive later or never, count what the workout says about itself, up to
// its own total.
// nil means nothing could be read. iOS doesn't say whether that is a refusal.
func dayActivity(energy: [(span: DateInterval, kcal: Double)], workouts: [DayWorkout], day: DateInterval)
  -> [String: Double]?
{
  var sums = ["moving": 0.0, "other": 0.0, "training": 0.0]
  let runs = covered(workouts.filter(\.distance).map(\.span), in: day)
  let all = covered(workouts.map(\.span), in: day)
  for step in energy where step.span.start >= day.start {
    let part = step.kcal * seconds(covered(runs, in: step.span)) / step.span.duration
    let inWorkouts = step.kcal * seconds(covered(all, in: step.span)) / step.span.duration
    sums["moving"]! += part
    sums["other"]! += step.kcal - part
    sums["training"]! += inWorkouts - part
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
    let missing = min(rate * (seconds(next) - seconds(counted)), max(0, kcal - measured))
    for total in workout.distance ? ["moving"] : ["other", "training"] { sums[total]! += missing }
    counted = next
  }
  return counted.isEmpty ? nil : sums
}

// What the phone needs to send totals while Today is closed, without the app's code.
struct HourlyPlan: Codable {
  // Which time counting was turned on. The server refuses totals for an earlier one.
  let id: String
  var zone: String
  // What part of each total counts at the chosen level.
  var share: [String: Double]
  // The day of the last send, noted before it. The server may keep totals even if its
  // answer gets lost, so `sent` and its time are only set once it answers.
  var day: String?
  var sent: [String: Int]?
  var at: Date?
  // Counts the sends, from the app too. Only the newest one's answer says what is there.
  var turn = 0

  func today(_ now: Date = Date()) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: zone) ?? .current
    let d = calendar.dateComponents([.year, .month, .day], from: now)
    return String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
  }
  // The totals to send, or .some(nil) to withdraw them because Health no longer shows any,
  // for example after the only workout is deleted. .none stays quiet, because each send is
  // a request, a database write and a widget refresh. Within ten minutes of the last one,
  // the app waits for 100 kcal, and so does this.
  func toSend(_ reading: [String: Double]?, on day: String, now: Date = Date())
    -> [String: Int]??
  {
    guard let reading else { return self.day == day ? .some(nil) : .none }
    let next = reading.mapValues { Int($0.rounded()) }
    guard self.day == day, let sent else { return next }
    let recent = at.map { now.timeIntervalSince($0) < 600 } ?? false
    // A workout that arrives after its energy changes only the split.
    let change = max(
      abs(counted(next) - counted(sent)), abs(workouts(next) - workouts(sent)))
    return change >= (recent ? 100 : 30) ? next : .none
  }
  private func counted(_ totals: [String: Int]) -> Double {
    totals.reduce(0) { $0 + Double($1.value) * (share[$1.key] ?? 0) }
  }
  private func workouts(_ totals: [String: Int]) -> Double {
    counted(["moving": totals["moving"] ?? 0, "other": totals["training"] ?? 0])
  }
}
