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
  let protein: Bool
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let s = item.summary, s.day.isEmpty || s.valid(item.date), let g = s.goals {
        let value = protein ? s.protein : Double(s.calories)
        let goal = protein ? g.protein : Double(g.calories)
        let marker = protein ? s.proteinFraction : s.elapsed(item.date)
        Text(
          "\(Int(abs(goal-value).rounded())) \(protein ? "g protein":"kcal") \(value>goal ? "over":"left")"
        ).font(.headline).lineLimit(1).minimumScaleFactor(0.6)
        PaceBar(
          fraction: value / goal, marker: marker, tint: protein ? palette.protein : palette.calories
        )
        Text(
          "\(Int(value.rounded())) of \(Int(goal.rounded())) · pace \(Int((marker*goal).rounded()))"
        ).font(.caption2).lineLimit(1).minimumScaleFactor(0.65)
      } else {
        Text("Open Today to sync")
      }
    }.privacySensitive().containerBackground(.black, for: .widget)
  }
}
struct CalorieFace: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayCalories", provider: Provider()) {
      Face(item: $0, protein: false)
    }
    .configurationDisplayName("Calorie pace").description("Calories by waking hours.")
    .supportedFamilies([.accessoryRectangular])
  }
}
struct ProteinFace: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayProtein", provider: Provider()) {
      Face(item: $0, protein: true)
    }
    .configurationDisplayName("Protein pace").description("Protein by calories eaten.")
    .supportedFamilies([.accessoryRectangular])
  }
}
@main struct Faces: WidgetBundle {
  var body: some Widget {
    CalorieFace()
    ProteinFace()
  }
}
