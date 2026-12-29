import AppIntents
import Foundation
import Security
import WidgetKit

#if os(iOS)
  internal import TodayNative
#endif

@available(iOS 16.0, *)
private func report(_ key: NutrientKey) async -> String {
  let store = SummaryStore()
  #if os(watchOS)
    let source = "watch-siri"
    let live: Summary? = nil
  #else
    let source = "siri"
    let live = try? await store.fetch(source: source)
  #endif
  guard let s = live ?? store.cached(), s.valid(Date()) else {
    noteOutcome(source, "target", 503)
    return "Open Today to refresh your goals."
  }
  noteOutcome(source, "target", live == nil ? 304 : 200)
  let prefix = live == nil ? "From your last sync. " : ""
  guard let t = s.metrics.first(where: { $0.key == key.rawValue }) else {
    return prefix + "No \(key.label.lowercased()) target set."
  }
  // "At least 18" instead of "18+".
  let logged = quantityTotal(t.total, t.unit, unknown: t.unknown)
    .replacingOccurrences(of: "+", with: "")
  let missing = t.unknown > 0 ? "At least " : ""
  let goal = t.direction == "min" ? "minimum" : "maximum"
  let pace = s.marker(t, Date())
  let progress =
    s.goals == nil
    ? ""
    : " Pace is \(quantity(pace*t.amount, t.unit)) \(t.unit). \(t.detail(pace).replacingOccurrences(of:"✓ ",with:""))."
  return
    (prefix
    + "\(t.label). \(missing)\(logged) \(t.unit) logged. Daily \(goal) \(quantity(t.amount, t.unit)) \(t.unit)."
    + progress).replacingOccurrences(of: "<", with: "less than ")
}

@available(iOS 16.0, *)
struct CheckTargetIntent: AppIntent {
  static var title: LocalizedStringResource = "Check daily target"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
  @Parameter(title: "Nutrient") var nutrient: NutrientKey
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await report(nutrient)
    return .result(dialog: "\(answer)")
  }
}

#if os(iOS)
  @available(iOS 16.0, *)
  enum LimitKind: String, AppEnum {
    case min, max
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Goal type"
    static var caseDisplayRepresentations: [LimitKind: DisplayRepresentation] = [
      .min: "Minimum", .max: "Maximum",
    ]
  }
  // Private app keychain. No access group shared with widgets or Watch.
  private func targetsCredential() -> Data? {
    guard let base = UserDefaults(suiteName: group)?.string(forKey: "endpoint") else { return nil }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "TodayTargets",
      kSecAttrAccount as String: base, kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else { return nil }
    return item as? Data
  }
  // `owner` is the credential read before the question, so an answer can't reach
  // the diary of someone who signed in meanwhile.
  private func changeGoal(
    _ key: NutrientKey, owner: Data?, amount: Double? = nil, direction: String? = nil
  ) async -> String {
    let defaults = UserDefaults(suiteName: group)
    let action = amount == nil ? "remove_target" : "set_target"
    guard let base = defaults?.string(forKey: "endpoint"),
      let url = URL(string: base + "/v1/" + action)
    else { return "Open Today to connect." }
    #if targetEnvironment(simulator)
      let demo = ["http://127.0.0.1:4187", "http://127.0.0.1:4189"].contains(base)
    #else
      let demo = false
    #endif
    guard demo || url.scheme == "https" else { return "Check your Today connection." }
    guard let owner, targetsCredential() == owner else { return "Open Today to connect." }
    do {
      var req = URLRequest(url: url, timeoutInterval: 10)
      req.httpMethod = "POST"
      var payload: [String: Any] = ["key": key.rawValue]
      if let amount, let direction {
        payload["amount"] = amount
        payload["direction"] = direction
      }
      req.httpBody = try JSONSerialization.data(withJSONObject: payload)
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.setValue("siri", forHTTPHeaderField: "X-Today-Source")
      req.setValue(
        "Bearer " + String(decoding: owner, as: UTF8.self), forHTTPHeaderField: "Authorization")
      let (body, response) = try await URLSession.shared.data(for: req)
      let code = (response as? HTTPURLResponse)?.statusCode ?? 503
      noteOutcome("siri", "target", code == 200 ? 200 : 503)
      let reply = try VoiceSync.withSnapshot {
        // Don't put this diary's totals in a widget that now belongs to someone else.
        guard code == 200, defaults?.string(forKey: "endpoint") == base,
          targetsCredential() == owner
        else {
          return "Couldn’t confirm the change. Check Today."
        }
        let summary = try JSONDecoder().decode(Summary.self, from: body)
        defaults?.set(
          String(decoding: try JSONEncoder().encode(summary), as: UTF8.self), forKey: "today")
        WidgetCenter.shared.reloadAllTimelines()
        return amount == nil
          ? "Removed the \(key.label) target." : "Updated the \(key.label) target."
      }
      // Otherwise the Watch keeps asking for goals that were just set.
      await VoiceSync.publish(slot: nil, day: "")
      return reply
    } catch {
      noteOutcome("siri", "target", 503)
      return "Couldn’t confirm the change. Check Today."
    }
  }
  @available(iOS 16.0, *)
  struct SetTargetIntent: AppIntent {
    static var title: LocalizedStringResource = "Set daily target"
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Nutrient") var nutrient: NutrientKey
    @Parameter(title: "Goal type") var kind: LimitKind
    @Parameter(
      title: "Amount",
      description:
        "Use kcal for calories, µg for vitamin D, mg for minerals and grams for other nutrients.")
    var amount: Double
    func perform() async throws -> some IntentResult & ProvidesDialog {
      guard amount.isFinite, amount > 0, amount <= 1_000_000,
        (amount * 1000).rounded() / 1000 == amount,
        nutrient != .calories || (amount <= 50000 && amount.rounded() == amount)
      else {
        return .result(dialog: "Enter a positive amount. Calories must be whole numbers.")
      }
      // Say so when the goal being saved isn't exactly the amount read out.
      let shown = quantity(amount, nutrient.unit)
      let said =
        shown.hasPrefix("<")
        ? "less than \(shown.dropFirst())" : (shown == amount.formatted() ? "" : "about ") + shown
      let question =
        "Set your daily \(nutrient.label.lowercased()) \(kind == .min ? "minimum":"maximum") to \(said) \(nutrient.unit)?"
      let owner = targetsCredential()
      try await requestConfirmation(result: .result(dialog: "\(question)"))
      let reply = await changeGoal(nutrient, owner: owner, amount: amount, direction: kind.rawValue)
      return .result(dialog: "\(reply)")
    }
  }
  @available(iOS 16.0, *)
  struct RemoveTargetIntent: AppIntent {
    static var title: LocalizedStringResource = "Remove daily target"
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Nutrient") var nutrient: NutrientKey
    func perform() async throws -> some IntentResult & ProvidesDialog {
      guard nutrient != .calories else {
        return .result(dialog: "Calories are required. Use Set daily target to change them.")
      }
      let name = nutrient.label
      let owner = targetsCredential()
      try await requestConfirmation(result: .result(dialog: "Remove your \(name) target?"))
      let reply = await changeGoal(nutrient, owner: owner)
      return .result(dialog: "\(reply)")
    }
  }
#endif

@available(iOS 16.0, *)
struct BudgetIntent: AppIntent {
  static var title: LocalizedStringResource = "Check calorie pace"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await report(.calories)
    return .result(dialog: "\(answer)")
  }
}
@available(iOS 16.0, *)
struct ProteinIntent: AppIntent {
  static var title: LocalizedStringResource = "Check protein pace"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await report(.protein)
    return .result(dialog: "\(answer)")
  }
}
// The metadata extractor skips conditional statements inside the shortcut builder.
// Keep each platform's complete phrase list visible to the compiler.
#if os(iOS)
  @available(iOS 16.0, *)
  struct TodayShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
      AppShortcut(
        intent: CheckTargetIntent(),
        phrases: [
          "Check my \(\.$nutrient) target in \(.applicationName)",
          "Check my \(\.$nutrient) in \(.applicationName)",
        ], shortTitle: "Check target", systemImageName: "chart.bar")
      AppShortcut(
        intent: LogMealIntent(),
        phrases: ["Log a meal in \(.applicationName)", "Log food in \(.applicationName)"],
        shortTitle: "Log a meal", systemImageName: "fork.knife")
      AppShortcut(
        intent: LogFavoriteIntent(),
        phrases: [
          "Log \(\.$favorite) in \(.applicationName)", "Log a favorite in \(.applicationName)",
        ], shortTitle: "Log favorite", systemImageName: "star.fill")
      AppShortcut(
        intent: SaveFavoriteIntent(), phrases: ["Save a favorite in \(.applicationName)"],
        shortTitle: "Save favorite", systemImageName: "star")
      AppShortcut(
        intent: ManageFavoriteIntent(),
        phrases: [
          "Manage a favorite in \(.applicationName)",
          "Manage \(\.$favorite) in \(.applicationName)",
        ], shortTitle: "Manage favorite", systemImageName: "pencil")
      AppShortcut(
        intent: ListFavoritesIntent(), phrases: ["List my favorites in \(.applicationName)"],
        shortTitle: "List favorites", systemImageName: "list.bullet")
      AppShortcut(
        intent: SetTargetIntent(),
        phrases: [
          "Set my \(\.$nutrient) target in \(.applicationName)",
          "Set a target in \(.applicationName)",
        ], shortTitle: "Set target", systemImageName: "target")
      AppShortcut(
        intent: RemoveTargetIntent(),
        phrases: ["Remove my \(\.$nutrient) target in \(.applicationName)"],
        shortTitle: "Remove target", systemImageName: "minus.circle")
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
#else
  @available(iOS 16.0, *)
  struct TodayShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
      AppShortcut(
        intent: CheckTargetIntent(),
        phrases: [
          "Check my \(\.$nutrient) target in \(.applicationName)",
          "Check my \(\.$nutrient) in \(.applicationName)",
        ], shortTitle: "Check target", systemImageName: "chart.bar")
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
#endif
