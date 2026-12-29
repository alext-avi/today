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

  static func count(zone: String?, moving: Double, other: Double, day: String?, sent: Int?)
    -> String
  {
    // A send may be saving its result on another thread.
    VoiceSync.withSnapshot {
      guard let zone else {
        if plan != nil { forget() }
        return ""
      }
      var next = plan ?? HourlyPlan(zone: zone, moving: moving, other: other)
      (next.zone, next.moving, next.other) = (zone, moving, other)
      if let day { (next.day, next.sent) = (day, sent) }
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
        Task {
          // iOS ended the query. The next watch() starts new ones.
          if error != nil { await drop() }
          await send()
          done()
        }
      }
      queries.append(query)
      store.execute(query)
    }
  }
  @MainActor private static func drop() {
    queries.forEach(store.stop)
    queries = []
  }
  @MainActor private static func stop() {
    guard plan == nil else { return }
    drop()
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
    request.setValue("health", forHTTPHeaderField: "X-Today-Source")
    request.setValue("1", forHTTPHeaderField: "X-Today-Targets")
    request.setValue("Bearer " + owner, forHTTPHeaderField: "Authorization")
    request.httpBody = try? JSONSerialization.data(withJSONObject: ["day": day, "calories": total])
    guard let (body, response) = try? await URLSession.shared.data(for: request) else { return }
    let status = (response as? HTTPURLResponse)?.statusCode
    let summary = status == 200 ? try? JSONDecoder().decode(Summary.self, from: body) : nil
    VoiceSync.withSnapshot {
      // Someone else may have signed in, or counting may have stopped, meanwhile.
      guard let now = credential(), now == (base, owner), var next = self.plan else { return }
      // Counting was turned off elsewhere. Sending again takes a new choice here.
      if status == 409 { return forget() }
      // On another day, the server didn't keep the total.
      guard let summary, summary.day == day else { return }
      (next.day, next.sent) = (day, total)
      self.plan = next
      guard summary.valid(Date()), let json = try? JSONEncoder().encode(summary),
        SummaryStore().cached().map({ $0.asOf <= summary.asOf }) ?? true
      else { return }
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
