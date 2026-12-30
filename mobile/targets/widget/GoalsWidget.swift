import AppIntents
import SwiftUI
import WidgetKit

// A second widget kind. Making TodayWidget configurable could freeze the ones people
// have already placed.
struct PinnedGoal: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Goal"
  static var defaultQuery = PinnedGoals()
  let id: String
  var key: NutrientKey? { WidgetChoices.current.key(id) }
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(key?.label ?? "Choose goal")") }
}
struct PinnedGoals: EntityQuery {
  // Keeps a choice whose goal is unpinned for now.
  func entities(for ids: [String]) async throws -> [PinnedGoal] {
    let choices = WidgetChoices.current
    return ids.filter { choices.key($0) != nil }.map(PinnedGoal.init)
  }
  func suggestedEntities() async throws -> [PinnedGoal] {
    let choices = WidgetChoices.current
    return SummaryStore().cached()?.metrics.filter { $0.pinned && $0.key != "calories" }
      .compactMap { choices.ids[$0.key].map(PinnedGoal.init) } ?? []
  }
}
// What VoiceOver reads first: calories, a pinned nutrient, or the default without a choice.
struct PaceMetric: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Pace"
  static var defaultQuery = PaceMetrics()
  static let automatic = PaceMetric(id: "automatic")
  let id: String
  var key: String? { WidgetChoices.current.key(id)?.rawValue }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(WidgetChoices.current.key(id)?.label ?? "Automatic")")
  }
}
struct PaceMetrics: EntityQuery {
  func entities(for ids: [String]) async throws -> [PaceMetric] {
    let choices = WidgetChoices.current
    return ids.filter { $0 == "automatic" || choices.key($0) != nil }.map(PaceMetric.init)
  }
  func suggestedEntities() async throws -> [PaceMetric] {
    let calories = WidgetChoices.current.ids["calories"].map { [PaceMetric(id: $0)] } ?? []
    return [.automatic] + calories
      + (try await PinnedGoals().suggestedEntities()).map { PaceMetric(id: $0.id) }
  }
}
struct ChooseGoals: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose goals"
  static var description = IntentDescription(
    "Pinned nutrients to show beside calories, and the pace VoiceOver reads first.")
  @Parameter(title: "Pace VoiceOver reads first") var pace: PaceMetric?
  @Parameter(
    title: "Goals",
    size: [
      .systemSmall: IntentCollectionSize(min: 0, max: 1),
      .systemMedium: IntentCollectionSize(min: 0, max: 2),
      .systemLarge: IntentCollectionSize(min: 0, max: 5),
    ])
  var goals: [PinnedGoal]?
}
// Inside a provider, `Entry` is its own entry type.
typealias DiaryEntry = Entry
struct GoalsEntry: TimelineEntry {
  let today: DiaryEntry
  let chosen: [String]
  let metric: String?
  var date: Date { today.date }
}
struct GoalsProvider: AppIntentTimelineProvider {
  private func chosen(_ intent: ChooseGoals) -> [String] { (intent.goals ?? []).compactMap { $0.key?.rawValue } }
  func placeholder(in context: Context) -> GoalsEntry {
    func goal(_ key: NutrientKey, _ direction: String, _ total: Double, _ amount: Double)
      -> DailyTarget
    {
      DailyTarget(
        key: key.rawValue, direction: direction, amount: amount, total: total, unknown: 0,
        pinned: true)
    }
    return GoalsEntry(
      today: DiaryEntry(
        date: Date(),
        summary: Summary(
          day: "", zone: "UTC", asOf: "", calories: 1240, protein: 61,
          goals: Goals(calories: 2000, protein: 120),
          targets: [
            goal(.protein, "min", 61, 120), goal(.fiber, "min", 18, 30),
            goal(.vitaminD, "min", 12, 20), goal(.sodium, "max", 1100, 2300),
            goal(.iron, "min", 9, 18),
          ])), chosen: [], metric: nil)
  }
  func snapshot(for intent: ChooseGoals, in context: Context) async -> GoalsEntry {
    if context.isPreview { return placeholder(in: context) }
    return GoalsEntry(
      today: DiaryEntry(date: Date(), summary: SummaryStore().cached()),
      chosen: chosen(intent), metric: intent.pace?.key)
  }
  func timeline(for intent: ChooseGoals, in context: Context) async -> Timeline<GoalsEntry> {
    let base = await withCheckedContinuation { done in
      Provider().getTimeline(in: context) { done.resume(returning: $0) }
    }
    return Timeline(
      entries: base.entries.map { GoalsEntry(today: $0, chosen: chosen(intent), metric: intent.pace?.key) },
      policy: base.policy)
  }
}
struct GoalsWidget: Widget {
  var body: some WidgetConfiguration {
    if #available(iOS 26.0, *) {
      return configuration.pushHandler(RefreshPush.self)
    } else {
      return configuration
    }
  }
  private var configuration: some WidgetConfiguration {
    AppIntentConfiguration(kind: "TodayGoals", intent: ChooseGoals.self, provider: GoalsProvider())
    {
      TodayView(entry: $0.today, chosen: $0.chosen, metric: $0.metric)
    }
    .configurationDisplayName("Today goals")
    .description("Calories and the pinned goals you choose.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}
