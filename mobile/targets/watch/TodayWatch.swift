import SwiftUI
import WatchConnectivity
import WidgetKit

final class Link: NSObject, ObservableObject, WCSessionDelegate {
  @Published var notice = ""
  @Published var summary = SummaryStore().cached()
  override init() {
    super.init()
    WCSession.default.delegate = self
    WCSession.default.activate()
  }
  func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {
    if state == .activated {
      receive(session.receivedApplicationContext)
      DispatchQueue.main.async { self.refresh() }
    }
  }
  func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
    receive(context)
  }
  func receive(_ context: [String: Any]) {
    guard let legacy = context["today"] as? String else { return }
    let json = legacy.isEmpty ? (context["todayWithTargets"] as? String ?? "") : legacy
    DispatchQueue.main.async {
      let defaults = UserDefaults(suiteName: group)
      if let theme = context["appearance"] as? String { defaults?.set(theme, forKey: "appearance") }
      if let data = json.data(using: .utf8),
        let incoming = try? JSONDecoder().decode(Summary.self, from: data),
        let current = self.summary, incoming.asOf < current.asOf
      {
        return
      }
      defaults?.set(json, forKey: "today")
      self.summary = SummaryStore().cached()
      if !json.isEmpty { noteOutcome("watch", "sync", self.summary == nil ? 503 : 200) }
      self.relay()
      let cached = context["cached"] as? Bool == true
      self.notice = cached ? "Couldn’t refresh. Showing last sync." : ""
      if cached { noteOutcome("watch", "refresh", self.summary == nil ? 503 : 304) }
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
  func relay() {
    let session = WCSession.default
    guard session.activationState == .activated,
      let defaults = UserDefaults(suiteName: group)
    else { return }
    let batch = defaults.dictionaryRepresentation().filter { $0.key.hasPrefix("diag.") }
    guard !batch.isEmpty else { return }
    do { try session.updateApplicationContext(["outcomes": batch]) } catch { return }
    for key in batch.keys { defaults.removeObject(forKey: key) }
  }
  func refresh() {
    relay()
    if WCSession.default.isReachable {
      notice = "Syncing…"
      WCSession.default.sendMessage(
        ["refresh": true], replyHandler: { self.receive($0) },
        errorHandler: { _ in
          noteOutcome("watch", "connection", 503)
          DispatchQueue.main.async { self.notice = "Open Today on iPhone to refresh." }
        })
    } else {
      noteOutcome("watch", "connection", 204)
      notice = "Open Today on iPhone to refresh."
    }
  }
}
@main struct TodayWatch: App {
  @AppStorage("appearance", store: UserDefaults(suiteName: group)) private var appearance = "Coast"
  @Environment(\.colorScheme) private var scheme
  private var palette: TodayPalette { TodayPalette(name: appearance, systemDark: scheme == .dark) }
  @StateObject var link = Link()
  @Environment(\.scenePhase) var phase
  var body: some Scene {
    WindowGroup {
      TimelineView(.everyMinute) { ctx in
        ScrollView {
          VStack(alignment: .leading, spacing: 10) {
            Text("Today").font(.headline).foregroundStyle(palette.protein)
            if let s = link.summary, s.valid(ctx.date), s.goals != nil {
              ForEach(s.metrics, id: \.key) { t in
                let pace = s.marker(t, ctx.date)
                VStack(alignment: .leading, spacing: 5) {
                  Text(t.label + " · " + t.direction).font(.headline)
                  Text(t.intake).font(.body)
                  PaceBar(
                    fraction: t.total / t.amount, marker: pace,
                    tint: t.key == "calories" ? palette.calories : palette.protein)
                  Text(t.detail(pace)).font(.caption)
                }.fixedSize(horizontal: false, vertical: true)
              }
              if let t = try? Date(
                s.asOf, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
              {
                Text("Updated \(t,style:.time)").font(.caption2).foregroundStyle(
                  .white.opacity(0.76))
              }
            } else if link.summary?.needsGoals(ctx.date) == true {
              Text("Open Today on iPhone to set your goals.").font(.caption)
            } else {
              Text("Open Today on iPhone to sync your goals.").font(.caption)
            }
            // Without goals, opening the phone app is already the advice above.
            if !link.notice.isEmpty, link.summary?.needsGoals(ctx.date) != true {
              Text(link.notice).font(.caption2)
            }
            Button("Refresh") { link.refresh() }
          }.padding(.horizontal, 4).privacySensitive()
        }
      }.onChange(of: phase) { _, p in if p == .active { link.refresh() } }
    }
  }
}
