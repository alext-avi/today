import Security
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let summary: Summary?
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
      let fresh = try? await SummaryStore().fetch()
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
  @Environment(\.widgetFamily) var family
  func metric(_ value: Double, _ goal: Double, _ label: String, _ tint: Color, _ marker: Double)
    -> some View
  {
    VStack(alignment: .leading, spacing: 5) {
      Text("\(Int(abs(goal-value).rounded())) " + label + (goal >= value ? " left" : " over")).font(
        .system(.headline, design: .rounded, weight: .bold)
      ).minimumScaleFactor(0.65).lineLimit(1)
      PaceBar(fraction: value / goal, marker: marker, tint: tint)
      if family == .systemMedium {
        Text("\(Int(value)) of \(Int(goal))").font(.caption).foregroundStyle(.white.opacity(0.76))
      }
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 2) {
        HStack(spacing: 4) {
          Image(systemName: palette.night ? "moon.fill" : "sun.max.fill").foregroundStyle(palette.protein)
          ViewThatFits(in: .horizontal) {
            Text("Today").fixedSize()
            Color.clear.frame(width: 0, height: 0)
          }
        }.font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.75)
        Spacer(minLength: 2)
        if let iso = entry.summary?.asOf,
          let time = try? Date(
            iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        {
          Text(time, style: .time).font(.caption2).lineLimit(1).layoutPriority(1)
        }
      }
      if let s = entry.summary, s.day.isEmpty || s.valid(entry.date), let g = s.goals {
        let layout =
          family == .systemMedium
          ? AnyLayout(HStackLayout(spacing: 18)) : AnyLayout(VStackLayout(spacing: 10))
        layout {
          metric(
            Double(s.calories), Double(g.calories), "kcal",
            palette.calories, s.elapsed(entry.date))
          metric(s.protein, g.protein, "g protein", palette.protein, s.proteinFraction)
        }
      } else {
        Text("Open Today to refresh your goals.").font(.subheadline)
      }
    }.foregroundStyle(.white).privacySensitive().containerBackground(
      palette.background, for: .widget)
  }
}
@main struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayWidget", provider: Provider()) { TodayView(entry: $0) }
      .configurationDisplayName("Today").description("Calories and protein left today.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
