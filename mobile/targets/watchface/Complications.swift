import AppIntents
import SwiftUI
import WidgetKit

struct Snapshot: TimelineEntry {
  let date: Date
  let summary: Summary?
}
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Snapshot {
    Snapshot(
      date: Date(),
      summary: Summary(
        day: "", zone: "UTC", asOf: "", calories: 1030, protein: 44,
        goals: Goals(calories: 2000, protein: 120)))
  }
  func getSnapshot(in context: Context, completion: @escaping (Snapshot) -> Void) {
    completion(
      context.isPreview
        ? placeholder(in: context) : Snapshot(date: Date(), summary: SummaryStore().cached()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Snapshot>) -> Void) {
    let s = SummaryStore().cached()
    let now = Date()
    noteOutcome("watch-face", "refresh", s?.valid(now) == true ? 200 : 204)
    let entries = stride(from: 0, through: 60, by: 5).map {
      Snapshot(date: now.addingTimeInterval(Double($0) * 60), summary: s)
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}
struct Face: View {
  @AppStorage("appearance", store: UserDefaults(suiteName: group)) private var appearance = "Coast"
  @Environment(\.colorScheme) private var scheme
  private var palette: TodayPalette { TodayPalette(name: appearance, systemDark: scheme == .dark) }
  let item: Snapshot
  let key: NutrientKey
  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      if let s = item.summary, s.day.isEmpty || s.valid(item.date), s.goals != nil {
        if let t = s.metrics.first(where: { $0.key == key.rawValue }) {
          let pace = s.marker(t, item.date)
          Text(t.label + " · " + t.state(pace)).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
          PaceBar(
            fraction: t.total / t.amount, marker: pace,
            tint: key == .calories ? palette.calories : palette.protein)
          Text(t.intake + t.missing).font(.caption2).lineLimit(1).minimumScaleFactor(0.75)
        } else {
          Text("Pick a target in Today")
        }
      } else if item.summary?.needsGoals(item.date) == true {
        Text("Set goals in Today")
      } else {
        Text("Open Today to sync")
      }
    }.privacySensitive().containerBackground(.black, for: .widget)
  }
}
struct CalorieFace: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayCalories", provider: Provider()) {
      Face(item: $0, key: .calories)
    }
    .configurationDisplayName("Calorie pace").description("Calories by waking hours.")
    .supportedFamilies([.accessoryRectangular])
  }
}
struct ProteinFace: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayProtein", provider: Provider()) {
      Face(item: $0, key: .protein)
    }
    .configurationDisplayName("Protein pace").description("Protein by calories eaten.")
    .supportedFamilies([.accessoryRectangular])
  }
}
struct SelectTarget: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Daily target"
  @Parameter(title: "Nutrient", default: .fiber) var nutrient: NutrientKey
}
struct TargetEntry: TimelineEntry {
  let date: Date
  let summary: Summary?
  let key: NutrientKey
}
struct TargetProvider: AppIntentTimelineProvider {
  func recommendations() -> [AppIntentRecommendation<SelectTarget>] {
    NutrientKey.allCases.map { key in
      let intent = SelectTarget()
      intent.nutrient = key
      return AppIntentRecommendation(intent: intent, description: "\(key.label)")
    }
  }
  func placeholder(in context: Context) -> TargetEntry {
    TargetEntry(date: Date(), summary: Provider().placeholder(in: context).summary, key: .protein)
  }
  func snapshot(for configuration: SelectTarget, in context: Context) async -> TargetEntry {
    TargetEntry(date: Date(), summary: SummaryStore().cached(), key: configuration.nutrient)
  }
  func timeline(for configuration: SelectTarget, in context: Context) async -> Timeline<TargetEntry>
  {
    let s = SummaryStore().cached()
    let now = Date()
    let entries = stride(from: 0, through: 60, by: 5).map {
      TargetEntry(
        date: now.addingTimeInterval(Double($0) * 60), summary: s, key: configuration.nutrient)
    }
    return Timeline(entries: entries, policy: .atEnd)
  }
}
struct TargetFace: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: "TodayTarget", intent: SelectTarget.self, provider: TargetProvider()
    ) { e in
      Face(item: Snapshot(date: e.date, summary: e.summary), key: e.key)
    }.configurationDisplayName("Daily target").description("Pick a nutrient to track.")
      .supportedFamilies([.accessoryRectangular])
  }
}
@main struct Faces: WidgetBundle {
  var body: some Widget {
    CalorieFace()
    ProteinFace()
    TargetFace()
  }
}
