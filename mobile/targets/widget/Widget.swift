import Security
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let summary: Summary?
  // The day ended while signed in, which is not the same as having no account.
  var rollover = false
  var preferred: [String] = []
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
  let slot = WidgetReports.save(report, in: defaults)
  var ack = request
  ack.httpBody = data
  URLSession.shared.dataTask(with: ack) { _, response, _ in
    if (response as? HTTPURLResponse)?.statusCode == 200 {
      WidgetReports.acknowledge(slot, id: id.uuidString.lowercased(), in: defaults)
    }
  }.resume()
}
struct Provider: TimelineProvider {
  var selected: [String]? = nil

  // Remember the subject, never the words or slot name. A new reminder or a
  // newly eligible group shouldn't displace a still-valid choice. Each row
  // count can win ViewThatFits. Carry picks through the timeline in date order.
  private static let lock = NSLock()
  private func timelineEntries(_ dates: [Date], _ summary: Summary?, _ context: Context) -> [Entry] {
    guard let summary, let defaults = UserDefaults(suiteName: group) else {
      return dates.map { Entry(date: $0, summary: summary) }
    }
    let widget = widgetKey(context.family, selected)
    let ids = WidgetChoices.current.ids
    let key = widgetKey(context.family, selected?.compactMap { ids[$0] })
    Self.lock.lock()
    defer { Self.lock.unlock() }
    var picks = defaults.dictionary(forKey: "widgetHeaders") as? [String: [String]] ?? [:]
    let saved = picks
    var rolling: [String: [String]] = [:]
    let entries = dates.map { date in
      guard summary.valid(date), summary.staleSince(date) == nil else {
        return Entry(date: date, summary: summary)
      }
      let period = Header.part(summary.calendar.component(.hour, from: date))
      let bucket = key + "." + period
      let next = Header.winners(summary, at: date, widget: widget, selected: selected ?? [],
        capacity: capacity(context.family), previous: rolling[bucket] ?? picks[bucket] ?? [])
      if rolling[bucket] == nil { picks[bucket] = next }
      rolling[bucket] = next
      return Entry(date: date, summary: summary, preferred: next)
    }
    if picks != saved && !ids.isEmpty && ids == WidgetChoices.current.ids {
      defaults.set(picks, forKey: "widgetHeaders")
    }
    return entries
  }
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
      var dates = (Array(stride(from: 0, through: 60, by: 5)) + [90, 120, 150, 180, 210, 240]).map {
        now.addingTimeInterval(Double($0) * 60)
      }
      // Do not leave a morning greeting on screen after noon.
      for hour in [12, 17] {
        if let boundary = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: now),
          boundary > now, boundary <= now.addingTimeInterval(4 * 3600) { dates.append(boundary) }
      }
      var entries = timelineEntries(Set(dates).sorted().filter { $0 < midnight }, s, context)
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
private func capacity(_ family: WidgetFamily) -> Int {
  family == .systemLarge ? 5 : family == .systemMedium ? 2 : 1
}
private func widgetKey(_ family: WidgetFamily, _ selected: [String]?) -> String {
  "\(family.rawValue)." + (selected?.joined(separator: ".") ?? "today")
}
struct TodayView: View {
  @AppStorage("appearance", store: UserDefaults(suiteName: group)) private var appearance = "Coast"
  @Environment(\.colorScheme) private var scheme
  private var palette: TodayPalette { TodayPalette(name: appearance, systemDark: scheme == .dark) }
  let entry: Entry
  var chosen: [String]? = nil
  @Environment(\.widgetFamily) var family
  @Environment(\.redactionReasons) private var redacted
  @ScaledMetric(relativeTo: .caption) private var mark = 14.0
  // How many nutrients fit beside calories.
  private var limit: Int { capacity(family) }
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
        content(count, spacing: 16, inner: 6)
        content(count, spacing: 10, inner: 4)
        content(count, spacing: 4, inner: 2)
        content(count, spacing: 4, inner: 2, allowLine: false)
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
      // Beyond these sizes text is cut off instead of getting easier to read.
      .dynamicTypeSize(...(family == .systemSmall ? DynamicTypeSize.xxLarge : .accessibility2))
      .foregroundStyle(.white).privacySensitive().containerBackground(
        palette.background, for: .widget)
  }
  // The pace is only spoken. The bars show it.
  private func header(_ hidden: Int, lines: [String]) -> some View {
    let pace = ready?.pace(entry.date)
    // Without goals, the widget asks for them. If that is old news, say so.
    let since = (ready ?? entry.summary.flatMap { $0.valid(entry.date) ? $0 : nil })?.staleSince(
      entry.date)
    var spoken = pace?.spoken ?? "Today"
    if hidden > 0 { spoken += ". \(hidden) more pinned in Today" }
    if let since { spoken += ". As of " + since.formatted(date: .omitted, time: .shortened) }
    let secure = redacted.contains(.privacy)
    func row(_ line: String?) -> some View {
      HStack(spacing: 4) {
        SunriseMark(sun: palette.calories, horizon: palette.protein).frame(height: min(mark, 18))
        if let line { Text(verbatim: line).fontWeight(.medium).fixedSize() }
        Spacer(minLength: 0)
        if let since { Text("as of \(since, style: .time)").minimumScaleFactor(0.5) }
        if hidden > 0 { Text("+\(hidden)").bold().minimumScaleFactor(0.5) }
      }.font(.caption2).lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Header.spoken(line, details: spoken, privateData: secure))
    }
    return ViewThatFits(in: .horizontal) {
      ForEach(secure ? [] : lines, id: \.self) { line in row(line) }
      row(nil)
    }
  }

  private func lines(_ rows: [DailyTarget], count: Int) -> [String] {
    guard !redacted.contains(.privacy), let ready,
      let header = Header(ready, date: entry.date, rows: rows, widget: widgetKey(family, chosen)),
      let subject = header.pick(keeping: count < entry.preferred.count ? entry.preferred[count] : nil)
    else { return [] }
    return header.choices(subject)
  }

  private func content(_ count: Int, spacing: CGFloat, inner: CGFloat, allowLine: Bool = true) -> some View {
    VStack(alignment: .leading, spacing: spacing) {
      let shown = ready?.shown(chosen ?? [], limit: count)
      header(shown?.hidden ?? 0, lines: allowLine ? lines(shown?.rows ?? [], count: count) : [])
      if let s = ready {
        ForEach(shown?.rows ?? [], id: \.key) { t in
          let marker = s.marker(t, entry.date)
          VStack(alignment: .leading, spacing: inner) {
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 0) {
                t.title(redacted).bold()
                Spacer(minLength: 5)
                Text(t.amounts)
              }
              // As one text, the name and amount shrink together.
              (t.title(redacted).bold() + Text("  " + t.amounts)).minimumScaleFactor(0.45)
            }.font(.caption).lineLimit(1)
            PaceBar(s, t, marker: marker, palette: palette)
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
      .configurationDisplayName("Today").description("Calories and pinned daily targets.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
