import ExpoModulesCore
import HealthKit
import WidgetKit

// Downhill skiing is left out, because a lift and gravity do much of the distance.
private let distances: Set<HKWorkoutActivityType> = [
  .running, .walking, .hiking, .cycling, .handCycling, .swimming, .rowing, .paddleSports,
  .crossCountrySkiing, .skatingSports, .wheelchairWalkPace, .wheelchairRunPace,
]
private func hasDistance(_ workout: HKWorkout) -> Bool {
  if #available(iOS 16.0, *), workout.workoutActivityType == .swimBikeRun { return true }
  return distances.contains(workout.workoutActivityType)
}
private func activeCalories(of workout: HKWorkout) -> Double? {
  guard #available(iOS 16.0, *) else { return nil }
  return workout.statistics(for: active)?.sumQuantity()?.doubleValue(for: .kilocalorie())
}
func readActivity(_ store: HKHealthStore, zone: String) async throws -> [String: Double]? {
  guard #available(iOS 15.4, *) else { return nil }
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = TimeZone(identifier: zone) ?? .current
  let now = Date()
  let day = DateInterval(start: calendar.startOfDay(for: now), end: now)
  // iOS throws when it was never asked about a type. The other one still counts.
  func known<T>(_ read: () async throws -> [T]) async throws -> [T] {
    do { return try await read() } catch HKError.errorAuthorizationNotDetermined { return [] }
  }
  let today = HKQuery.predicateForSamples(withStart: day.start, end: day.end)
  // Health adds up the samples itself, so a phone and a Watch aren't both counted.
  // Short steps share out a sample that crosses midnight or the end of a workout.
  let energy = try await known {
    var steps = [(span: DateInterval, kcal: Double)]()
    try await HKStatisticsCollectionQueryDescriptor(
      predicate: .quantitySample(type: active, predicate: today), options: .cumulativeSum,
      anchorDate: day.start, intervalComponents: DateComponents(minute: 5)
    ).result(for: store).enumerateStatistics(from: day.start, to: day.end) { step, _ in
      if let sum = step.sumQuantity() {
        steps.append(
          (
            DateInterval(start: step.startDate, end: step.endDate),
            sum.doubleValue(for: .kilocalorie())
          ))
      }
    }
    return steps
  }
  let workouts = try await known {
    try await HKSampleQueryDescriptor(predicates: [.workout(today)], sortDescriptors: [])
      .result(for: store).map { workout in
        DayWorkout(
          span: DateInterval(start: workout.startDate, end: workout.endDate),
          kcal: activeCalories(of: workout), distance: hasDistance(workout))
      }
  }
  return dayActivity(energy: energy, workouts: workouts, day: day)
}

// Sends the day's activity while Today is closed. iOS wakes the app at most hourly, when
// Health has something new, and stops for good if three wakes go unanswered.
public final class HourlyActivity: ExpoAppDelegateSubscriber {
  private static let store = HKHealthStore()
  private static let types: [HKSampleType] = [active, .workoutType()]
  private static let key = "hourlyActivity"
  @MainActor private static var queries = [HKObserverQuery]()
  @MainActor private static var sending: Task<Void, Never>?

  private static var plan: HourlyPlan? {
    get {
      UserDefaults.standard.data(forKey: key).flatMap {
        try? JSONDecoder().decode(HourlyPlan.self, from: $0)
      }
    }
    set {
      UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: key)
    }
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Apple asks for this before launching ends, or a wake finds nobody listening.
    if Self.plan != nil { MainActor.assumeIsolated { Self.watch() } }
    return true
  }

  static func count(zone: String?, moving: Double, other: Double, day: String?, sent: Int?)
    -> String
  {
    guard let zone else {
      let was = plan != nil
      plan = nil
      if was { Task { @MainActor in stop() } }
      return ""
    }
    var next = plan ?? HourlyPlan(zone: zone, moving: moving, other: other)
    (next.zone, next.moving, next.other) = (zone, moving, other)
    if let day { (next.day, next.sent) = (day, sent) }
    plan = next
    Task { @MainActor in watch() }
    return next.day ?? ""
  }

  @MainActor private static func watch() {
    guard queries.isEmpty, plan != nil, HKHealthStore.isHealthDataAvailable() else { return }
    for type in types {
      let query = HKObserverQuery(sampleType: type, predicate: nil) { _, done, error in
        guard error == nil else { return done() }
        Task {
          await send()
          done()
        }
      }
      queries.append(query)
      store.execute(query)
      store.enableBackgroundDelivery(for: type, frequency: .hourly) { _, _ in }
    }
  }
  @MainActor private static func stop() {
    guard plan == nil else { return }
    queries.forEach(store.stop)
    queries = []
    for type in types { store.disableBackgroundDelivery(for: type) { _, _ in } }
  }

  // Energy and a workout often arrive together. Answer both with one reading.
  @MainActor private static func send() async {
    if let sending { return await sending.value }
    // While Today is open, it reads Health itself.
    guard UIApplication.shared.applicationState == .background else { return }
    let task = Task { await sendOnce() }
    sending = task
    await task.value
    sending = nil
  }
  private static func sendOnce() async {
    // The credential, like Health, can't be read while the phone is locked.
    guard let plan, let (base, owner) = credential(), let url = URL(string: base + "/v1/activity"),
      url.scheme == "https"
    else { return }
    let day = plan.today()
    // Leave a withdrawn total to the app, which can say why. A failed read is never zero.
    guard let reading = try? await readActivity(store, zone: plan.zone), plan.today() == day,
      let total = plan.toSend(reading, on: day)
    else { return }
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer " + owner, forHTTPHeaderField: "Authorization")
    request.httpBody = try? JSONSerialization.data(withJSONObject: ["day": day, "calories": total])
    guard let (body, response) = try? await URLSession.shared.data(for: request),
      (response as? HTTPURLResponse)?.statusCode == 200,
      let summary = try? JSONDecoder().decode(Summary.self, from: body),
      let json = try? JSONEncoder().encode(summary)
    else { return }
    VoiceSync.withSnapshot {
      // Someone else may have signed in, or counting may have stopped, meanwhile.
      guard let now = credential(), now == (base, owner), var next = self.plan else { return }
      (next.day, next.sent) = (day, total)
      self.plan = next
      UserDefaults(suiteName: group)?.set(String(decoding: json, as: UTF8.self), forKey: "today")
      WidgetCenter.shared.reloadAllTimelines()
    }
    WatchLink.shared.publish()
  }
  // The key that Siri uses to change goals on this phone.
  private static func credential() -> (String, String)? {
    guard let base = UserDefaults(suiteName: group)?.string(forKey: "endpoint") else { return nil }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "TodayTargets",
      kSecAttrAccount as String: base, kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data
    else { return nil }
    return (base, String(decoding: data, as: UTF8.self))
  }
}
