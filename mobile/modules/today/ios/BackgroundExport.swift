import BackgroundTasks
import ExpoModulesCore
import UIKit

// Has meals exported to Health while Today is closed. The export itself, its saved place
// and its retries are in mobile/diary.ts, so there is only one. This only asks for it and
// keeps the app awake meanwhile.
public final class BackgroundExport: ExpoAppDelegateSubscriber {
  private static let task = "today.export"
  private static let key = "backgroundExport"
  // Set while the app's JavaScript listens.
  @MainActor private static var ask: ((Int) -> Void)?
  // What to do when each run ends. The number keeps a run that iOS had cut short from
  // ending a later one when it answers at last.
  @MainActor private static var waiting = [Int: (Bool) -> Void]()
  @MainActor private static var count = 0

  static var on: Bool {
    get { UserDefaults.standard.bool(forKey: key) }
    set {
      UserDefaults.standard.set(newValue, forKey: key)
      if !newValue { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: task) }
    }
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Apple asks for this before launching ends.
    BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.task, using: .main) { task in
      Self.schedule()
      MainActor.assumeIsolated {
        let run = Self.start { task.setTaskCompleted(success: $0) }
        task.expirationHandler = { Task { @MainActor in Self.finish(run, false) } }
      }
    }
    return true
  }
  public func applicationDidEnterBackground(_ application: UIApplication) { Self.schedule() }

  // For people who don't count activity, whom nothing else wakes. iOS decides when.
  private static func schedule() {
    guard on else { return }
    let request = BGAppRefreshTaskRequest(identifier: task)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 3600)
    try? BGTaskScheduler.shared.submit(request)
  }

  @MainActor static func listen(_ ask: ((Int) -> Void)?) {
    self.ask = ask
    // iOS may have started the app for this, before its JavaScript was ready.
    if let ask { waiting.keys.sorted().forEach(ask) }
  }
  @MainActor static func finish(_ run: Int, _ ended: Bool) {
    waiting.removeValue(forKey: run)?(ended)
  }
  // Keeps the app awake until the export has ended or iOS wants the time back.
  @discardableResult
  @MainActor static func start(_ done: @escaping (Bool) -> Void = { _ in }) -> Int {
    count += 1
    let run = count
    // While Today is open, it exports by itself.
    guard on, UIApplication.shared.applicationState == .background else {
      done(false)
      return run
    }
    let time = UIApplication.shared.beginBackgroundTask {
      MainActor.assumeIsolated { finish(run, false) }
    }
    guard time != .invalid else {
      done(false)
      return run
    }
    waiting[run] = { ended in
      done(ended)
      UIApplication.shared.endBackgroundTask(time)
    }
    ask?(run)
    return run
  }
}
