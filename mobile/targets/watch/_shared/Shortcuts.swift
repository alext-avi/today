import AppIntents
import Foundation

@available(iOS 16.0, *)
private func report(proteinOnly: Bool) async -> String {
  let store = SummaryStore()
  #if os(watchOS)
    let source = "watch-siri"
    let live: Summary? = nil
  #else
    let source = "siri"
    let live = try? await store.fetch(source: source)
  #endif
  let operation = proteinOnly ? "protein" : "budget"
  guard let s = live ?? store.cached(), s.valid(Date()), let g = s.goals else {
    noteOutcome(source, operation, 503)
    return "Open Today to refresh your goals."
  }
  noteOutcome(source, operation, live == nil ? 304 : 200)
  let pace = Int((Double(g.calories) * s.elapsed(Date())).rounded())
  let protein = g.protein * s.proteinFraction
  let gap = Int((protein - s.protein).rounded())
  let status = gap > 0 ? "\(gap) grams behind protein pace." : "On protein pace."
  let prefix = live == nil ? "From your last sync. " : ""
  if proteinOnly {
    return prefix
      + "You’ve had \(Int(s.protein.rounded())) grams of protein. At \(s.calories) calories, your pace is \(Int(protein.rounded())) grams. "
      + status
  }
  let left = g.calories - s.calories
  return prefix
    + "You’ve eaten \(s.calories) calories. Your pace is \(pace). You’re \(abs(left)) calories \(left<0 ? "over budget":"under budget"). "
    + status
}

@available(iOS 16.0, *)
struct BudgetIntent: AppIntent {
  static var title: LocalizedStringResource = "Check calorie pace"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await report(proteinOnly: false)
    return .result(dialog: "\(answer)")
  }
}
@available(iOS 16.0, *)
struct ProteinIntent: AppIntent {
  static var title: LocalizedStringResource = "Check protein pace"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await report(proteinOnly: true)
    return .result(dialog: "\(answer)")
  }
}
@available(iOS 16.0, *)
struct TodayShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: BudgetIntent(),
      phrases: [
        "Check my calorie pace in \(.applicationName)", "Check my budget in \(.applicationName)",
      ], shortTitle: "Calorie pace", systemImageName: "sun.max")
    AppShortcut(
      intent: ProteinIntent(),
      phrases: [
        "Check my protein pace in \(.applicationName)", "Check my protein in \(.applicationName)",
      ], shortTitle: "Protein pace", systemImageName: "chart.bar")
  }
}
