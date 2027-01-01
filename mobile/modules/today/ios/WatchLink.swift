import Foundation
import WatchConnectivity

// The phone sends daily totals and accepts only fixed Watch diagnostic fields.
final class WatchLink: NSObject, WCSessionDelegate {
  static let shared = WatchLink()
  private let defaults = UserDefaults(suiteName: group)
  private var context: [String: Any] {
    let cached = defaults?.string(forKey: "today") ?? ""
    // Pre-target Watch builds divide by the protein goal.
    let summary = try? JSONDecoder().decode(Summary.self, from: Data(cached.utf8))
    let json = summary?.watchJSON ?? ""
    let needsTargets = summary?.goals?.protein == 0
    return [
      "today": needsTargets ? "" : json,
      "todayWithTargets": needsTargets ? json : "",
      "appearance": defaults?.string(forKey: "appearance") ?? "Coast",
    ]
  }
  func publish() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.activationState != .activated {
      session.delegate = self
      session.activate()
    } else if session.isPaired && session.isWatchAppInstalled {
      do { try session.updateApplicationContext(context) } catch {
        defaults?.set(
          [
            "source": "watch", "operation": "sync", "status": 503,
            "at": Int(Date().timeIntervalSince1970 * 1000),
          ], forKey: "diag.watch.sync.503")
      }
    }
  }
  func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {
    if state == .activated { publish() }
  }
  func sessionWatchStateDidChange(_ session: WCSession) { publish() }
  func session(_ session: WCSession, didReceiveApplicationContext userInfo: [String: Any]) {
    guard let values = userInfo["outcomes"] as? [String: [String: Any]] else { return }
    for event in values.values {
      guard let source = event["source"] as? String,
        ["watch", "watch-face", "watch-siri"].contains(source),
        let op = event["operation"] as? String,
        ["refresh", "sync", "connection", "protein", "budget", "target"].contains(op),
        let status = event["status"] as? Int, [200, 204, 304, 503].contains(status),
        let at = event["at"] as? Int
      else { continue }
      defaults?.set(
        ["source": source, "operation": op, "status": status, "at": at],
        forKey: "diag." + source + "." + op + "." + String(status))
    }
  }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
  func session(
    _ session: WCSession, didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    guard message["refresh"] as? Bool == true else {
      replyHandler(context)
      return
    }
    Task {
      let fresh = try? await SummaryStore().fetch(source: "watch")
      var response = self.context
      response["cached"] = fresh == nil
      if fresh != nil { self.publish() }
      replyHandler(response)
    }
  }
}
