import Foundation
import WatchConnectivity

// Only the same daily totals displayed by the widget cross the device boundary.
final class WatchLink: NSObject, WCSessionDelegate {
  static let shared = WatchLink()
  private let defaults = UserDefaults(suiteName: "group.com.alexanderjthomas.today")
  private var context: [String: Any] { ["today": defaults?.string(forKey: "today") ?? ""] }
  func publish() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.activationState != .activated {
      session.delegate = self
      session.activate()
    } else if session.isPaired && session.isWatchAppInstalled {
      try? session.updateApplicationContext(context)
    }
  }
  func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {
    if state == .activated { publish() }
  }
  func sessionWatchStateDidChange(_ session: WCSession) { publish() }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
  func session(
    _ session: WCSession, didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    replyHandler(context)
  }
}
