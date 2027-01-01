import ExpoModulesCore
import HealthKit
import WidgetKit

// Sends the day's activity while Today is closed. iOS wakes the app at most hourly, when
// Health has something new, and stops for good if three wakes go unanswered.
public final class HourlyActivity: ExpoAppDelegateSubscriber {
  private static let store = HKHealthStore()
  private static let types: [HKSampleType] = [active, .workoutType()]
  private static let key = "hourlyActivity"
  @MainActor private static var queries = [HKObserverQuery]()
  @MainActor private static var sending: Task<Void, Never>?
  @MainActor private static var again = false
  // The number of the app's own last send. Only used while holding the snapshot.
  private static var appTurn = 0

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
  // iOS stops the wakes after three missed ones. Opening Today starts them again.
  public func applicationDidBecomeActive(_ application: UIApplication) {
    if Self.plan != nil { Self.enable() }
  }

  static func count(
    zone: String?, id: String, share: [String: Double], day: String?, sent: [String: Int]?
  ) -> String {
    // A send may be saving its result on another thread.
    VoiceSync.withSnapshot {
      guard let zone else {
        if plan != nil { forget() }
        return ""
      }
      var next =
        plan.flatMap { $0.id == id ? $0 : nil } ?? HourlyPlan(id: id, zone: zone, share: share)
      // The server forgets the day's totals when the time zone changes.
      if next.zone != zone { (next.day, next.sent) = (nil, nil) }
      (next.zone, next.share) = (zone, share)
      if let day {
        // Without totals, the app is about to send. With them, it got its answer.
        if sent == nil {
          next.turn += 1
          appTurn = next.turn
        }
        let known = appTurn == next.turn ? sent : nil
        if known == nil, sent != nil { next.turn += 1 }
        (next.day, next.sent, next.at) = (day, known, known.map { _ in Date() })
      }
      plan = next
      Task { @MainActor in watch() }
      return next.day ?? ""
    }
  }
  private static func forget() {
    plan = nil
    Task { @MainActor in stop() }
  }

  private static func enable() {
    for type in types {
      store.enableBackgroundDelivery(for: type, frequency: .hourly) { on, _ in
        if !on { noteOutcome("health", "authorize", 503) }
      }
    }
  }
  @MainActor private static func watch() {
    guard queries.isEmpty, plan != nil, HKHealthStore.isHealthDataAvailable() else { return }
    enable()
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
    }
  }
  @MainActor private static func stop() {
    guard plan == nil else { return }
    queries.forEach(store.stop)
    queries = []
    for type in types { store.disableBackgroundDelivery(for: type) { _, _ in } }
  }

  // Energy and a workout often arrive together. What comes in after a reading started gets
  // one more, or it would wait for the next wake. No more than one, because iOS is waiting.
  @MainActor private static func send() async {
    if let sending {
      again = true
      return await sending.value
    }
    // While Today is open, it reads Health itself.
    guard UIApplication.shared.applicationState == .background else { return }
    let task = Task { @MainActor in
      again = false
      if await sendOnce(), again, UIApplication.shared.applicationState == .background {
        await sendOnce()
      }
      BackgroundExport.start()
      sending = nil
    }
    sending = task
    await task.value
  }
  // Whether another try could go better than this one: not without a connection.
  @discardableResult private static func sendOnce() async -> Bool {
    // The credential, like Health, can't be read while the phone is locked.
    guard let plan, let (base, owner) = credential(), let url = URL(string: base + "/v1/activity"),
      url.scheme == "https"
    else { return false }
    let day = plan.today()
    // A read that fails, for example while locked, says nothing about the day.
    let reading: [String: Double]?
    do { reading = try await readActivity(store, zone: plan.zone) } catch { return false }
    guard plan.today() == day, let totals = plan.toSend(reading, on: day) else { return true }
    // Noted first. The server may keep the totals even if its answer gets lost.
    let turn: Int? = VoiceSync.withSnapshot {
      guard var next = self.plan, next.id == plan.id, next.zone == plan.zone,
        next.turn == plan.turn
      else { return nil }
      (next.day, next.sent) = (day, nil)
      next.turn += 1
      self.plan = next
      return next.turn
    }
    // The app has sent something since this reading began. Nobody knows which of the two is
    // newer, so read once more.
    guard let turn else {
      await MainActor.run { again = true }
      return true
    }
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("health", forHTTPHeaderField: "X-Today-Source")
    request.setValue("Bearer " + owner, forHTTPHeaderField: "Authorization")
    request.httpBody = try? JSONSerialization.data(withJSONObject: [
      "id": plan.id, "day": day, "zone": plan.zone, "reading": totals.map { $0 as Any } ?? NSNull(),
    ])
    let answer = try? await URLSession.shared.data(for: request)
    let status = (answer?.1 as? HTTPURLResponse)?.statusCode
    let summary =
      status == 200 ? answer.flatMap { try? JSONDecoder().decode(Summary.self, from: $0.0) } : nil
    VoiceSync.withSnapshot {
      // Someone else may have signed in, or counting may have stopped, meanwhile.
      guard let now = credential(), now == (base, owner), var next = self.plan, next.id == plan.id
      else { return }
      // Counting was turned off elsewhere, even if it's on again, or this phone signed out.
      if status == 409 || status == 401 { return forget() }
      // Today was opened and has sent some too. Nobody knows which came last, so send again.
      guard next.turn == turn else {
        next.sent = nil
        next.turn += 1
        self.plan = next
        return
      }
      // On another day or in another time zone, the server didn't keep the totals.
      guard let summary, summary.day == day, summary.zone == plan.zone else { return }
      // After a withdrawal, nothing of this phone's is left there.
      (next.day, next.sent, next.at) = (totals == nil ? nil : day, totals, Date())
      self.plan = next
      let previous = SummaryStore().cached()
      let updated = summary.keepingReminders(from: previous)
      guard summary.valid(Date()), let json = try? JSONEncoder().encode(updated),
        previous.map({ $0.asOf <= summary.asOf }) ?? true
      else { return }
      UserDefaults(suiteName: group)?.set(String(decoding: json, as: UTF8.self), forKey: "today")
      WidgetCenter.shared.reloadAllTimelines()
    }
    WatchLink.shared.publish()
    return status == 200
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
