import ExpoModulesCore
import UIKit
import UserNotifications

public final class TodayPushDelegate: ExpoAppDelegateSubscriber {
  @MainActor private static var token: String?
  @MainActor private static var failed = false

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
    Self.token = data.map { String(format: "%02x", $0) }.joined()
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    Self.failed = true
  }

  @MainActor static func register() async throws -> String {
    let center = UNUserNotificationCenter.current()
    guard try await center.requestAuthorization(options: [.alert, .sound]) else { return "" }
    if let token { return token }
    failed = false
    UIApplication.shared.registerForRemoteNotifications()
    for _ in 0..<100 {
      if let token { return token }
      if failed { break }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    return ""
  }

  // Stops alerts reaching this phone, even if the server still has its token.
  @MainActor static func unregister() {
    token = nil
    UIApplication.shared.unregisterForRemoteNotifications()
  }
}
