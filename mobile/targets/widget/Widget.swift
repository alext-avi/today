import Security
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let summary: Summary?
  // The day ended while signed in, which is not the same as having no account.
  var rollover = false
}
// Lets the server ask iOS to refresh the widget after a change made elsewhere. The
// push carries nothing. The timeline below still refreshes without it.
@available(iOS 26.0, *)
struct RefreshPush: WidgetPushHandler {
  func pushTokenDidChange(_ info: WidgetPushInfo, widgets: [WidgetInfo]) {
    let body = widgets.isEmpty ? Self.none : Self.registration(info)
    Task { _ = try? await SummaryStore().fetch(register: body) }
  }
  // Sent with every timeline refresh, which covers a failed call above and a new sign-in.
  static func current() async -> Data? {
    await WidgetCenter.shared.currentPushInfo.map(registration)
  }
  private static let none = Data(#"{"token":null}"#.utf8)
  private static func registration(_ info: WidgetPushInfo) -> Data {
    let token = info.token.map { String(format: "%02x", $0) }.joined()
    return Data(#"{"token":"\#(token)"}"#.utf8)
  }
}
// Keep a bounded fallback in the App Group if iOS suspends the extension.
// Only the report is persisted. The authorization header stays in memory.
private func reportTimeline(_ id: UUID, _ request: URLRequest, result: String, started: TimeInterval) {
  let report: [String: Any] = [
    "source": "widget", "requestId": id.uuidString.lowercased(), "result": result,
    "at": Int(Date().timeIntervalSince1970 * 1000),
    "ms": min(120000, max(0, Int((ProcessInfo.processInfo.systemUptime - started) * 1000))),
  ]
  guard let data = try? JSONSerialization.data(withJSONObject: report) else { return }
  let defaults = UserDefaults(suiteName: group)
  // Fill unused slots first, then replace the oldest pending report.
  let slots = (0..<16).map { "diag.timeline." + String($0) }
  func stamp(_ key: String) -> Double {
    (defaults?.dictionary(forKey: key)?["at"] as? NSNumber)?.doubleValue ?? 0
  }
  let slot = slots.min { stamp($0) < stamp($1) }!
  defaults?.set(report, forKey: slot)
  var ack = request
  ack.httpBody = data
  URLSession.shared.dataTask(with: ack) { _, response, _ in
    if (response as? HTTPURLResponse)?.statusCode == 200,
      defaults?.dictionary(forKey: slot)?["requestId"] as? String == id.uuidString.lowercased() {
      defaults?.removeObject(forKey: slot)
    }
  }.resume()
}
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(
      date: Date(),
      summary: Summary(
        day: "", zone: "UTC", asOf: "", calories: 1240, protein: 61,
        goals: Goals(calories: 2000, protein: 120)))
  }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(
      context.isPreview
        ? placeholder(in: context) : Entry(date: Date(), summary: SummaryStore().cached()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    Task {
      let started = ProcessInfo.processInfo.systemUptime
      var receipt: (UUID, URLRequest, Bool)?
      var register: Data?
      if #available(iOS 26.0, *) { register = await RefreshPush.current() }
      let fresh = try? await SummaryStore().fetch(register: register) { receipt = ($0, $1, $2) }
      let s = fresh ?? SummaryStore().cached()
      if fresh == nil && receipt == nil { noteOutcome("widget", "refresh", s?.valid(Date()) == true ? 304 : 503) }
      let now = Date()
      let calendar = s?.calendar ?? .current
      let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
      // iOS may refresh much later than asked. Until then, the pace keeps moving, in
      // fewer steps because each one is drawn ahead of time.
      var entries = (Array(stride(from: 0, through: 60, by: 5)) + [90, 120, 150, 180, 210, 240]).map {
        now.addingTimeInterval(Double($0) * 60)
      }
      .filter { $0 < midnight }.map { Entry(date: $0, summary: s) }
      entries.append(Entry(date: midnight, summary: nil, rollover: s != nil))
      if let (id, request, replaced) = receipt {
        let result = fresh != nil ? "timeline" : (s?.valid(now) == true ? (replaced ? "superseded" : "cached") : "unavailable")
        reportTimeline(id, request, result: result, started: started)
      }
      completion(
        Timeline(entries: entries, policy: .after(min(midnight, now.addingTimeInterval(1200)))))
    }
  }
}
struct TodayView: View {
  @AppStorage("appearance", store: UserDefaults(suiteName: group)) private var appearance = "Coast"
  @Environment(\.colorScheme) private var scheme
  private var palette: TodayPalette { TodayPalette(name: appearance, systemDark: scheme == .dark) }
  let entry: Entry
  var chosen: [String] = []
  var metric: String? = nil
  @Environment(\.widgetFamily) var family
  @Environment(\.redactionReasons) private var redacted
  @ScaledMetric(relativeTo: .caption) private var mark = 14.0
  // How many nutrients fit beside calories.
  private var limit: Int { family == .systemLarge ? 5 : family == .systemMedium ? 2 : 1 }
  private var ready: Summary? {
    entry.summary.flatMap {
      ($0.day.isEmpty || $0.valid(entry.date)) && $0.goals != nil ? $0 : nil
    }
  }
  var body: some View {
    // Tighten rows first. Then larger text shows fewer goals and counts the rest,
    // instead of cutting rows off.
    ViewThatFits(in: .vertical) {
      ForEach((0...limit).reversed(), id: \.self) { count in
        content(count, spacing: 5, inner: 3)
        content(count, spacing: 2, inner: 1)
        content(count, spacing: 2, inner: 1, tight: true)
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
      // Three rows need a little of the system margin on the medium size.
      .padding(.vertical, -8)
      // Beyond these sizes text is cut off instead of getting easier to read.
      .dynamicTypeSize(...(family == .systemSmall ? DynamicTypeSize.xxxLarge : .accessibility2))
      .foregroundStyle(.white).privacySensitive().containerBackground(
        palette.background, for: .widget)
  }
  // One line if it fits, then two, then the extras on a line of their own. `tight` shrinks
  // the text instead, to keep a row of goals that would otherwise be dropped. Old totals
  // need a readable time more than another row.
  private func header(_ hidden: Int, tight: Bool) -> some View {
    let pace = ready?.pace(metric, entry.date)
    // Signed out, the choice may be someone else's.
    let signedOut = entry.summary == nil && !entry.rollover
    let label = pace?.label ?? (signedOut ? nil : metric.flatMap(HeaderPace.label))
    // Without goals, the widget asks for them. If that is old news, say so.
    let since = (ready ?? entry.summary.flatMap { $0.valid(entry.date) ? $0 : nil })?.staleSince(
      entry.date)
    let extras = HStack(spacing: 4) {
      if hidden > 0 { Text("+\(hidden)").bold() }
      if let since { Text("as of \(since, style: .time)") }
    }.font(.caption2).lineLimit(1)
    var spoken = pace?.spoken ?? label ?? "Today"
    if hidden > 0 { spoken += ". \(hidden) more pinned in Today" }
    if let since { spoken += ". As of " + since.formatted(date: .omitted, time: .shortened) }
    let title = HStack(spacing: 5) {
      SunriseMark(sun: palette.calories, horizon: palette.protein).frame(height: min(mark, 18))
      if let label { Text(label).bold() }
    }
    let gap = Text(pace?.gap ?? "")
    let line = HStack(spacing: 0) {
      title
      if let pace { Text(" · " + pace.gap).bold() }
      Spacer(minLength: 5)
      extras
    }.lineLimit(1)
    let two = VStack(alignment: .leading, spacing: 0) {
      title
      HStack(spacing: 0) {
        gap
        Spacer(minLength: 5)
        extras
      }
    }.lineLimit(1)
    return ViewThatFits(in: .horizontal) {
      line
      // The last option is used even if it has to shrink to fit.
      if pace == nil {
        title.lineLimit(1).minimumScaleFactor(0.5)
      } else if since == nil && tight && family == .systemMedium {
        line.minimumScaleFactor(0.6)
      } else if since == nil && tight {
        two
        two.minimumScaleFactor(0.5)
      } else {
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 0) {
            title
            Spacer(minLength: 5)
            extras
          }
          gap
        }.lineLimit(1)
        two
        VStack(alignment: .leading, spacing: 0) {
          title
          gap
          extras
        }.lineLimit(1).minimumScaleFactor(0.5)
      }
    }.font(.caption).accessibilityElement(children: .ignore)
      .accessibilityLabel(redacted.contains(.privacy) ? "Today" : spoken)
  }
  private func content(_ count: Int, spacing: CGFloat, inner: CGFloat, tight: Bool = false)
    -> some View
  {
    VStack(alignment: .leading, spacing: spacing) {
      let shown = ready?.shown(chosen, limit: count)
      header(shown?.hidden ?? 0, tight: tight && (shown?.rows.count ?? 0) > 1)
      if let s = ready {
        ForEach(s.shown(chosen, limit: count).rows, id: \.key) { t in
          let marker = s.marker(t, entry.date)
          VStack(alignment: .leading, spacing: inner) {
            // "Calories" already names the unit, and the small size has no room for it.
            let intake =
              family == .systemSmall && t.key == "calories"
              ? t.intake.replacingOccurrences(of: " kcal", with: "") : t.intake
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 0) {
                Text(t.label).bold()
                Spacer(minLength: 5)
                Text(intake)
              }
              // As one text, the name and amount shrink together.
              (Text(t.label).bold() + Text("  " + intake)).minimumScaleFactor(0.5)
            }.font(.caption).lineLimit(1)
            PaceBar(
              fraction: t.total / t.amount, marker: marker,
              tint: t.key == "calories" ? palette.calories : palette.protein)
            Text(t.direction + " · " + t.detail(marker)).font(.caption2).lineLimit(1)
              .minimumScaleFactor(0.78)
          }
        }
      } else if entry.summary?.needsGoals(entry.date) == true {
        Text("Open Today to set your goals.").font(.subheadline)
      } else {
        Text("Open Today to refresh your goals.").font(.subheadline)
      }
    }
  }
}
@main struct TodayWidgets: WidgetBundle {
  var body: some Widget {
    TodayWidget()
    GoalsWidget()
  }
}
struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    if #available(iOS 26.0, *) {
      return configuration.pushHandler(RefreshPush.self)
    } else {
      return configuration
    }
  }
  private var configuration: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayWidget", provider: Provider()) { TodayView(entry: $0) }
      .configurationDisplayName("Today").description("Pace, calories and pinned daily targets.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
