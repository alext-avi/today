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
  @MainActor private static var ask: (() -> Void)?
  @MainActor private static var waiting = [CheckedContinuation<Void, Never>]()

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
      task.expirationHandler = { Task { @MainActor in Self.finish() } }
      Task { @MainActor in
        await Self.run()
        task.setTaskCompleted(success: true)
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

  @MainActor static func listen(_ ask: (() -> Void)?) {
    self.ask = ask
    // iOS may have started the app for this, before its JavaScript was ready.
    if !waiting.isEmpty { ask?() }
  }
  @MainActor static func finish() {
    let done = waiting
    waiting = []
    done.forEach { $0.resume() }
  }
  // Returns when the export has ended or iOS wants the time back.
  @MainActor static func run() async {
    // While Today is open, it exports by itself.
    guard on, UIApplication.shared.applicationState == .background else { return }
    let time = UIApplication.shared.beginBackgroundTask { finish() }
    await withCheckedContinuation { next in
      waiting.append(next)
      if waiting.count == 1 { ask?() }
    }
    UIApplication.shared.endBackgroundTask(time)
  }
}
