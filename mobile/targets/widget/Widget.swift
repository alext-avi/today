import Security
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let summary: Summary?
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
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(
      date: Date(),
      summary: Summary(
        day: "", zone: "UTC", asOf: "", calories: 1240, protein: 74,
        goals: Goals(calories: 2000, protein: 120)))
  }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(
      context.isPreview
        ? placeholder(in: context) : Entry(date: Date(), summary: SummaryStore().cached()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    Task {
      var register: Data?
      if #available(iOS 26.0, *) { register = await RefreshPush.current() }
      let fresh = try? await SummaryStore().fetch(register: register)
      let s = fresh ?? SummaryStore().cached()
      if fresh == nil { noteOutcome("widget", "refresh", s?.valid(Date()) == true ? 304 : 503) }
      let now = Date()
      let calendar = s?.calendar ?? .current
      let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
      var entries = stride(from: 0, through: 60, by: 5).map {
        now.addingTimeInterval(Double($0) * 60)
      }
      .filter { $0 < midnight }.map { Entry(date: $0, summary: s) }
      entries.append(Entry(date: midnight, summary: nil))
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
  @Environment(\.widgetFamily) var family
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
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
      // Three rows need a little of the system margin on the medium size.
      .padding(.vertical, -8)
      .foregroundStyle(.white).privacySensitive().containerBackground(
        palette.background, for: .widget)
  }
  private func content(_ count: Int, spacing: CGFloat, inner: CGFloat) -> some View {
    VStack(alignment: .leading, spacing: spacing) {
      HStack(spacing: 2) {
        HStack(spacing: 4) {
          Image(systemName: palette.night ? "moon.fill" : "sun.max.fill").foregroundStyle(
            palette.protein)
          ViewThatFits(in: .horizontal) {
            Text("Today").fixedSize()
            Color.clear.frame(width: 0, height: 0)
          }
        }.font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.75)
        Spacer(minLength: 2)
        if let hidden = ready?.shown(chosen, limit: count).hidden, hidden > 0 {
          Text("+\(hidden)").font(.caption2.bold()).fixedSize().padding(.trailing, 3)
            .accessibilityLabel("\(hidden) more pinned in Today")
        }
        if let iso = entry.summary?.asOf,
          let time = try? Date(
            iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        {
          Text(time, style: .time).font(.caption2).lineLimit(1).layoutPriority(1)
        }
      }
      if let s = ready {
        ForEach(s.shown(chosen, limit: count).rows, id: \.key) { t in
          let marker = s.marker(t, entry.date)
          VStack(alignment: .leading, spacing: inner) {
            HStack(spacing: 3) {
              Text(t.label).bold()
              Spacer(minLength: 0)
              Text(t.intake)
            }.font(.caption).lineLimit(1).minimumScaleFactor(0.75)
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
      .configurationDisplayName("Today").description("Calories and pinned daily targets.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
