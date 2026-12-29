import AppIntents
import Security
import SwiftUI
import WidgetKit

let group = "group.com.alexanderjthomas.today"
enum NutrientKey: String, Codable, CaseIterable {
  case calories, protein, fiber, carbohydrate, fat, saturatedFat, sugar, addedSugar, sodium,
    potassium, calcium, iron, vitaminD
  var label: String {
    switch self {
    case .calories: return "Calories"
    case .protein: return "Protein"
    case .fiber: return "Fiber"
    case .carbohydrate: return "Carbohydrate"
    case .fat: return "Fat"
    case .saturatedFat: return "Saturated fat"
    case .sugar: return "Sugar"
    case .addedSugar: return "Added sugar"
    case .sodium: return "Sodium"
    case .potassium: return "Potassium"
    case .calcium: return "Calcium"
    case .iron: return "Iron"
    case .vitaminD: return "Vitamin D"
    }
  }
  var unit: String {
    switch self {
    case .calories: return "kcal"
    case .sodium, .potassium, .calcium, .iron: return "mg"
    case .vitaminD: return "µg"
    default: return "g"
    }
  }
}

#if !TODAY_NATIVE_POD
@available(iOS 16.0, *)
extension NutrientKey: AppEnum {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Nutrient"
  static var caseDisplayRepresentations: [NutrientKey: DisplayRepresentation] = [
    .calories: "Calories",
    .protein: "Protein",
    .fiber: "Fiber",
    .carbohydrate: "Carbohydrate",
    .fat: "Fat",
    .saturatedFat: "Saturated fat",
    .sugar: "Sugar",
    .addedSugar: "Added sugar",
    .sodium: "Sodium",
    .potassium: "Potassium",
    .calcium: "Calcium",
    .iron: "Iron",
    .vitaminD: "Vitamin D",
  ]
}
#endif
private func thousandths(_ value: Double) -> Double { (value * 1000).rounded() / 1000 }
// Rounded twice, because a computed 14.5 can be 14.499999999999998.
private func whole(_ value: Double) -> Double { thousandths(value).rounded() }
// An amount as people read it. Grams are whole. mg and µg stay exact, because 1.4 mg of
// iron isn't 1. `shown` in nutrients.ts matches it.
func quantity(_ value: Double, _ unit: String) -> String {
  let v = unit == "g" ? whole(value) : thousandths(value)
  return value > 0 && v == 0 ? "<1" : v.formatted()
}
// The same for Siri, which says so when that isn't exactly the amount.
func spokenQuantity(_ value: Double, _ unit: String) -> String {
  let shown = quantity(value, unit)
  if shown.hasPrefix("<") { return "less than \(shown.dropFirst())" }
  return (shown == value.formatted() ? "" : "about ") + shown
}
// A total. With unknown amounts it's at least that, such as 12+, so it rounds down.
func quantityTotal(_ value: Double, _ unit: String, unknown: Int) -> String {
  guard unknown > 0 else { return quantity(value, unit) }
  return quantity(unit == "g" ? thousandths(value).rounded(.down) : value, unit) + "+"
}
// What's left or over. From 1 g up it adds up with the two amounts shown beside it.
func quantityGap(_ goal: Double, _ value: Double, _ unit: String) -> String {
  guard unit == "g" else { return quantity(abs(goal - value), unit) }
  let exact = thousandths(abs(goal - value))
  if exact < 1 { return exact > 0 ? "<1" : "0" }
  return quantity(abs(whole(goal) - whole(value)), unit)
}
struct DailyTarget: Codable {
  let key: String
  let direction: String
  let amount, total: Double
  let unknown: Int
  let pinned: Bool
  var nutrient: NutrientKey? { NutrientKey(rawValue: key) }
  var label: String { nutrient?.label ?? key }
  var unit: String { nutrient?.unit ?? "" }
  var intake: String {
    quantityTotal(total, unit, unknown: unknown) + " / " + quantity(amount, unit) + " " + unit
  }
  var missing: String { unknown > 0 ? " · " + String(unknown) + " unknown" : "" }
  func state(_ fraction: Double) -> String {
    if direction == "min" {
      if total >= amount { return "✓ Met" }
      if unknown > 0 { return "Incomplete" }
      return total < amount * fraction ? "Behind" : "On pace"
    }
    if total > amount { return "Over" }
    if total >= amount * 0.8 || total > amount * fraction { return "Nearing" }
    return unknown > 0 ? "Incomplete" : "Within"
  }
  func detail(_ fraction: Double) -> String {
    let diff = amount - total
    let remaining =
      unknown > 0 || (direction == "min" && diff <= 0)
      ? "" : " · " + quantityGap(amount, total, unit) + " " + unit + (diff < 0 ? " over" : " left")
    return state(fraction) + missing + remaining
  }
}
struct Goals: Codable {
  let calories: Int
  let protein: Double
  var calorieDirection: String? = nil
  var wake: String? = nil
  var sleep: String? = nil
}
// WidgetKit persists configuration after sign-out. Only opaque choices from
// the current sign-in may resolve to nutrients.
struct WidgetChoices {
  static let storageKey = "widgetChoiceIDs"
  // A refresh keeps the choices and adds any new nutrient. Signing out ends them.
  static func next(_ ids: [String: String], signedIn: Bool) -> [String: String] {
    guard signedIn else { return [:] }
    return NutrientKey.allCases.reduce(into: ids) { $0[$1.rawValue] = $0[$1.rawValue] ?? UUID().uuidString }
  }
  static var current: WidgetChoices {
    WidgetChoices(ids: UserDefaults(suiteName: group)?.dictionary(forKey: storageKey) as? [String: String] ?? [:])
  }
  let ids: [String: String]
  func key(_ id: String) -> NutrientKey? {
    ids.first { $0.value == id }.flatMap { NutrientKey(rawValue: $0.key) }
  }
}

struct Summary: Codable {
  let day, zone, asOf: String
  let calories: Int
  let protein: Double
  let goals: Goals?
  var targets: [DailyTarget]? = nil
  var metrics: [DailyTarget] {
    var list = (targets ?? []).filter { $0.nutrient != nil && $0.amount > 0 }
    if let g = goals, g.calories > 0 {
      if targets == nil && g.protein > 0 {
        list.append(
          DailyTarget(
            key: "protein", direction: "min", amount: g.protein, total: protein, unknown: 0,
            pinned: true))
      }
      list.insert(
        DailyTarget(
          key: "calories", direction: g.calorieDirection ?? "max", amount: Double(g.calories),
          total: Double(calories), unknown: 0, pinned: true), at: 0)
    }
    return list
  }
  // Calories, then the nutrients a widget asks for, or else the first pinned ones.
  // `hidden` counts the ones that didn't fit.
  func shown(_ chosen: [String], limit: Int) -> (rows: [DailyTarget], hidden: Int) {
    let calories = metrics.filter { $0.key == "calories" }
    let pinned = metrics.filter { $0.pinned && $0.key != "calories" }
    var picked: [DailyTarget] = []
    for key in chosen {
      if let t = pinned.first(where: { $0.key == key }), !picked.contains(where: { $0.key == key }) {
        picked.append(t)
      }
    }
    // Unpinned or removed goals can't leave the widget empty.
    let list = picked.isEmpty ? pinned : picked
    return (calories + list.prefix(limit), max(0, list.count - limit))
  }
  func marker(_ t: DailyTarget, _ date: Date) -> Double {
    t.key == "calories" ? elapsed(date) : proteinFraction
  }
  var calendar: Calendar {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: zone) ?? .current
    return c
  }
  func elapsed(_ date: Date) -> Double {
    func minutes(_ value: String?, _ fallback: Int) -> Int {
      let parts = value?.split(separator: ":").compactMap { Int($0) } ?? []
      return parts.count == 2 ? parts[0] * 60 + parts[1] : fallback
    }
    let start = minutes(goals?.wake, 420)
    let end = minutes(goals?.sleep, 1380)
    let current =
      calendar.component(.hour, from: date) * 60 + calendar.component(.minute, from: date)
    return min(1, max(0, Double(current - start) / Double(max(1, end - start))))
  }
  var proteinFraction: Double { min(1, Double(calories) / Double(max(1, goals?.calories ?? 1))) }
  // Up to date, but the account has no goals yet. Refreshing would not help.
  func needsGoals(_ date: Date, refreshNotice: String = "") -> Bool {
    // A same-day snapshot can predate a goal change on another device.
    refreshNotice.isEmpty && goals == nil && valid(date)
  }
  func valid(_ date: Date) -> Bool {
    let d = calendar.dateComponents([.year, .month, .day], from: date)
    return day == String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
  }
}
struct SummaryStore {
  func cached() -> Summary? {
    guard let json = UserDefaults(suiteName: group)?.string(forKey: "today") else { return nil }
    return try? JSONDecoder().decode(Summary.self, from: Data(json.utf8))
  }
  private func allowsEndpoint(_ url: URL) -> Bool {
    #if targetEnvironment(simulator)
      if ["http://127.0.0.1:4187/v1/widget", "http://127.0.0.1:4189/v1/widget"].contains(
        url.absoluteString)
      {
        return true
      }
    #endif
    return url.scheme == "https"
  }
  // `register` tells the server where to send refresh pushes for this phone's widgets.
  func fetch(source: String = "widget", register: Data? = nil) async throws -> Summary? {
    let defaults = UserDefaults(suiteName: group)
    guard let base = defaults?.string(forKey: "endpoint"),
      let url = URL(string: base + "/v1/widget"), allowsEndpoint(url)
    else { return nil }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrAccessGroup as String: group,
      kSecAttrService as String: "TodayWidget", kSecAttrAccount as String: "summary",
      kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    let previous = defaults?.string(forKey: "today")
    var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 7)
    req.setValue("1", forHTTPHeaderField: "X-Today-Targets")
    req.setValue(source, forHTTPHeaderField: "X-Today-Source")
    req.setValue(
      "Bearer " + String(decoding: data, as: UTF8.self), forHTTPHeaderField: "Authorization")
    if let register {
      req.httpMethod = "POST"
      req.httpBody = register
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    let (body, response) = try await URLSession.shared.data(for: req)
    guard (response as? HTTPURLResponse)?.statusCode == 200,
      defaults?.string(forKey: "endpoint") == base,
      defaults?.string(forKey: "today") == previous
    else { return nil }
    let summary = try JSONDecoder().decode(Summary.self, from: body)
    guard summary.valid(Date()) else { return nil }
    // Only forward decoded totals, even if the server adds other fields.
    defaults?.set(
      String(decoding: try JSONEncoder().encode(summary), as: UTF8.self), forKey: "today")
    // After an app update, the goal picker works before the app has been opened. Otherwise
    // leave the ids alone, because the app may be clearing them for a sign-out.
    let ids = WidgetChoices.current.ids
    let all = WidgetChoices.next(ids, signedIn: true)
    if all != ids { defaults?.set(all, forKey: WidgetChoices.storageKey) }
    return summary
  }
}

struct PaceBar: View {
  let fraction, marker: Double
  let tint: Color
  var body: some View {
    GeometryReader { geo in
      ZStack(alignment: .leading) {
        Capsule().fill(.white.opacity(0.22))
        Capsule().fill(tint).frame(width: geo.size.width * min(1, max(0, fraction)))
        Capsule().fill(.white).frame(width: 2, height: geo.size.height + 5)
          .shadow(color: .black.opacity(0.6), radius: 1).offset(
            x: max(0, geo.size.width - 2) * marker)
      }.frame(height: geo.size.height)
    }.frame(height: 6).accessibilityLabel(
      "Progress \(Int(fraction*100)) percent, pace \(Int(marker*100)) percent")
  }
}

// Coalesce offline outcomes per source and operation. No nutrition or identity fields.
func noteOutcome(_ source: String, _ operation: String, _ status: Int) {
  let event: [String: Any] = [
    "source": source, "operation": operation, "status": status,
    "at": Int(Date().timeIntervalSince1970 * 1000),
  ]
  UserDefaults(suiteName: group)?.set(
    event, forKey: "diag." + source + "." + operation + "." + String(status))
}

// The phone sends a preference name, never a server-supplied color.
struct TodayPalette {
  let name: String
  let night: Bool
  init(name preference: String, systemDark: Bool) {
    name = preference.components(separatedBy: ":")[0]
    night = systemDark
  }
  var background: Color {
    if night { return .black }
    switch name {
    case "Coast": return Color(red: 0.04, green: 0.2, blue: 0.35)
    case "Midnight": return Color(red: 0.14, green: 0.12, blue: 0.26)
    default: return Color(red: 0.06, green: 0.23, blue: 0.20)
    }
  }
  var calories: Color {
    switch name {
    case "Coast": return Color(red: 1, green: 0.82, blue: 0.51)
    case "Midnight": return Color(red: 1, green: 0.71, blue: 0.53)
    default: return Color(red: 1, green: 0.74, blue: 0.40)
    }
  }
  var protein: Color {
    switch name {
    case "Coast":
      return night ? Color(red: 0.35, green: 0.74, blue: 1) : Color(red: 0.47, green: 0.9, blue: 1)
    case "Midnight": return Color(red: 0.71, green: 0.67, blue: 1)
    default: return Color(red: 0.55, green: 0.9, blue: 0.74)
    }
  }
}
