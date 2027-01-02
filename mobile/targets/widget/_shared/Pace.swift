import AppIntents
import Security
import SwiftUI
import WidgetKit

let group = "group.com.alexanderjthomas.today"

// Both widget providers run in the same extension. Serialize selection and
// replacement, including the check before a late upload clears its slot.
enum WidgetReports {
  private static let lock = NSLock()
  private static let slots = (0..<16).map { "diag.timeline." + String($0) }

  static func save(_ report: [String: Any], in defaults: UserDefaults?) -> String {
    lock.withLock {
      func stamp(_ key: String) -> Double {
        (defaults?.dictionary(forKey: key)?["at"] as? NSNumber)?.doubleValue ?? 0
      }
      let slot = slots.min { stamp($0) < stamp($1) }!
      defaults?.set(report, forKey: slot)
      return slot
    }
  }

  static func acknowledge(_ slot: String, id: String, in defaults: UserDefaults?) {
    lock.withLock {
      if defaults?.dictionary(forKey: slot)?["requestId"] as? String == id {
        defaults?.removeObject(forKey: slot)
      }
    }
  }
}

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
  return value > 0 && v == 0 ? "<" + 1.formatted() : v.formatted()
}
// The same for Siri, which says so when that isn't exactly the amount.
func spokenQuantity(_ value: Double, _ unit: String) -> String {
  let shown = quantity(value, unit)
  if shown.hasPrefix("<") { return "less than \(shown.dropFirst())" }
  return (shown == value.formatted() ? "" : "about ") + shown
}
// A total. With unknown amounts it's at least that, such as 12+, so it rounds down.
func quantityTotal(_ value: Double, _ unit: String, unknown: Int, plus: Bool = true) -> String {
  guard unknown > 0 else { return quantity(value, unit) }
  return quantity(unit == "g" ? thousandths(value).rounded(.down) : value, unit)
    + (plus ? "+" : "")
}
// What's left or over. From 1 g up it adds up with the two amounts shown beside it.
func quantityGap(_ goal: Double, _ value: Double, _ unit: String) -> String {
  guard unit == "g" else { return quantity(abs(goal - value), unit) }
  let exact = thousandths(abs(goal - value))
  if exact < 1 { return quantity(exact > 0 ? 0.1 : 0, unit) }
  return quantity(abs(whole(goal) - whole(value)), unit)
}
struct DailyTarget: Codable, Equatable {
  let key: String
  let direction: String
  let amount, total: Double
  let unknown: Int
  let pinned: Bool
  var nutrient: NutrientKey? { NutrientKey(rawValue: key) }
  var label: String { nutrient?.label ?? key }
  var unit: String { nutrient?.unit ?? "" }
  // Beside the name "Calories", the number needs no unit.
  var amounts: String { amounts(plus: true) }
  // The Home Screen widgets leave out the plus. Their bar speaks the unknown count.
  func amounts(plus: Bool) -> String {
    quantityTotal(total, unit, unknown: unknown, plus: plus) + " / " + quantity(amount, unit)
      + (key == "calories" ? "" : " " + unit)
  }
  // A minimum that is met or a maximum that is passed.
  var outcome: String? {
    direction == "min" ? (total >= amount ? "met" : nil) : (total > amount ? "over" : nil)
  }
  // The name, with a check or an exclamation mark for that. As text, the mark shrinks with
  // the name. iOS hides private text block by block, so an extra block would give it away.
  func title(_ redacted: RedactionReasons) -> Text {
    guard let outcome, !redacted.contains(.privacy) else { return Text(label) }
    return Text(label) + Text(outcome == "met" ? " ✓" : " !").accessibilityLabel(", " + outcome)
  }
  var missing: String { unknown > 0 ? " · " + String(unknown) + " unknown" : "" }
  // Distance from the pace marker, without the noise of decimal arithmetic.
  func gap(_ fraction: Double) -> Double {
    ((total - amount * fraction) * 1_000_000).rounded() / 1_000_000
  }
  func state(_ fraction: Double) -> String {
    if let outcome { return outcome.capitalized }
    if direction == "min" {
      if unknown > 0 { return "Incomplete" }
      return gap(fraction) < 0 ? "Behind" : "On pace"
    }
    if total >= amount * 0.8 || gap(fraction) > 0 { return "Nearing" }
    return unknown > 0 ? "Incomplete" : "Within"
  }
  func detail(_ fraction: Double) -> String {
    let diff = amount - total
    let remaining =
      unknown > 0 || (direction == "min" && diff <= 0)
      ? "" : " · " + quantityGap(amount, total, unit) + " " + unit + (diff < 0 ? " over" : " left")
    return state(fraction) + missing + remaining
  }
  // How far protein or calories are from the pace marker, such as "Protein pace, 13 grams behind".
  func spokenPace(_ fraction: Double) -> String {
    let least = direction == "min"
    let over = !least && total > amount
    let diff = gap(over ? 1 : fraction)
    // With unknown amounts, "up to" rounds up, the rest down.
    let rule: FloatingPointRoundingRule =
      unknown == 0 ? .toNearestOrAwayFromZero : least && diff < 0 ? .up : .down
    // Match the row where it shows the same gap: over the limit, and once the marker is at
    // the end.
    let size =
      unknown == 0 && (over || fraction == 1)
      ? quantityGap(amount, total, unit) : quantity(abs(diff).rounded(rule), unit)
    // Foods with an unknown amount can only raise the total.
    let mayRise = !least && diff < 0 && unknown > 0
    let words: String
    if size == quantity(0, unit) {
      if over {
        words = "over limit"
      } else if mayRise {
        words = "just under, \(unknown) unknown"
      } else if !least && diff > 0 {
        // Too small to say, but the row says which side it is on.
        words = "just over pace" + (unknown > 0 ? ", \(unknown) unknown" : "")
      } else if unknown > 0 {
        words = least ? "on pace or ahead" : "on pace or over"
      } else {
        words = least && diff < 0 ? "just behind" : "on pace"
      }
    } else {
      let one = size == quantity(1, unit) || size.hasPrefix("<")
      let said =
        size.replacingOccurrences(of: "<", with: "less than ")
        + (key == "calories" ? " calorie" : " gram") + (one ? "" : "s")
      let limit = unknown == 0 ? "" : diff < 0 ? "up to " : "at least "
      words =
        mayRise
        ? said + " under, \(unknown) unknown"
        : limit + said
          + (over
            ? " over limit"
            : least ? (diff < 0 ? " behind" : " ahead") : (diff < 0 ? " under pace" : " over pace"))
    }
    return (key == "calories" ? "Calorie" : label) + " pace, " + words
  }
}
struct Goals: Codable, Equatable {
  let calories: Int
  let protein: Double
  var calorieDirection: String? = nil
  var wake: String? = nil
  var sleep: String? = nil
  // How much of `calories` is activity. Missing without any, or from an older server.
  var activity: Int? = nil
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

struct Summary: Codable, Equatable {
  let day, zone: String
  var asOf: String
  let calories: Int
  let protein: Double
  let goals: Goals?
  var targets: [DailyTarget]? = nil
  var hasEntries: Bool?
  var missingSlots: [String]?
  var remindersAsOf: String?
  // Limited replies omit reminders. An explicit empty list is authoritative.
  // Unexpected changes can mean a meal was logged elsewhere, filling a slot.
  func keepingReminders(
    from previous: Summary?, filling slot: String? = nil, addedCalories: Int = 0,
    addedProtein: Double = 0
  ) -> Summary {
    guard missingSlots == nil, let previous, previous.day == day, previous.zone == zone,
      previous.calories == calories - addedCalories,
      abs(previous.protein + addedProtein - protein) < 0.001
    else { return self }
    var copy = self
    copy.remindersAsOf = previous.remindersAsOf ?? previous.asOf
    copy.missingSlots = previous.missingSlots?.filter { $0 != slot }
    return copy
  }

  // The Watch never needs reminder names, even when the widget fetched this snapshot.
  var watchJSON: String {
    var copy = self
    copy.missingSlots = nil
    copy.remindersAsOf = nil
    copy.hasEntries = nil
    guard let data = try? JSONEncoder().encode(copy) else { return "" }
    return String(decoding: data, as: UTF8.self)
  }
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
  // Protein, or calories without that goal or once it's unpinned. The push digest
  // deliberately excludes unpinned goals, including their removal.
  func pace(_ date: Date) -> String? {
    guard day.isEmpty || valid(date), goals != nil else { return nil }
    let list = metrics.filter { $0.pinned }
    let target = list.first { $0.nutrient == .protein } ?? list.first { $0.nutrient == .calories }
    return target.map { $0.spokenPace(marker($0, date)) }
  }
  // When these totals were fetched, if that was long enough ago to matter. Widgets
  // normally refresh about every 20 minutes. A timeline has an entry an hour on,
  // so a little under that still shows it when the phone and server clocks differ.
  func staleSince(_ date: Date, timestamp: String? = nil) -> Date? {
    guard let time = fetched(timestamp), date.timeIntervalSince(time) >= 55 * 60 else { return nil }
    return time
  }
  private func fetched(_ timestamp: String? = nil) -> Date? {
    try? Date(timestamp ?? asOf, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  }
  // Whether the diary changed between two fetches so close together that one widget may
  // have drawn the older totals. The server counts both as told and sends no push.
  // Pushes are a minute apart, so the time limit keeps most of them from costing a second refresh.
  func disagrees(with other: Summary) -> Bool {
    guard let a = fetched(), let b = other.fetched(), abs(a.timeIntervalSince(b)) < 30 else { return false }
    var same = other
    same.asOf = asOf
    return self != same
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
  // Both widget providers run in the same extension. Compare and replace in one step.
  private static let lock = NSLock()
  var defaults = UserDefaults(suiteName: group)
  func cached() -> Summary? {
    guard let json = defaults?.string(forKey: "today") else { return nil }
    return try? JSONDecoder().decode(Summary.self, from: Data(json.utf8))
  }
  // Keeps the newest totals by the server's time, whichever answer arrives first.
  // `reload` says that a widget may already show the older ones.
  func save(_ summary: Summary) -> (kept: Bool, reload: Bool) {
    Self.lock.withLock {
      let last = cached()
      let reload = last?.disagrees(with: summary) ?? false
      guard last.map({ $0.asOf <= summary.asOf }) ?? true,
        let json = try? JSONEncoder().encode(summary)
      else { return (false, reload) }
      defaults?.set(String(decoding: json, as: UTF8.self), forKey: "today")
      return (true, reload)
    }
  }
  private func credential() -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrAccessGroup as String: group,
      kSecAttrService as String: "TodayWidget", kSecAttrAccount as String: "summary",
      kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
    return result as? Data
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
  func fetch(source: String = "widget", register: Data? = nil,
    receipt: ((UUID, URLRequest, Bool) -> Void)? = nil
  ) async throws -> Summary? {
    guard let base = defaults?.string(forKey: "endpoint"),
      let url = URL(string: base + "/v1/widget"), allowsEndpoint(url), let data = credential()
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
    if receipt != nil { req.setValue("1", forHTTPHeaderField: "X-Today-Receipt") }
    let (body, response) = try await URLSession.shared.data(for: req)
    guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
    let replaced = defaults?.string(forKey: "today") != previous
    if let receipt, http.value(forHTTPHeaderField: "X-Today-Receipt") == "supported",
      let id = http.value(forHTTPHeaderField: "X-Today-Request-Id").flatMap(UUID.init(uuidString:)) {
      // Do not forward the registration body or device token.
      var ack = URLRequest(url: url, timeoutInterval: 3)
      ack.httpMethod = "POST"
      ack.setValue(req.value(forHTTPHeaderField: "Authorization"), forHTTPHeaderField: "Authorization")
      ack.setValue("application/json", forHTTPHeaderField: "Content-Type")
      ack.setValue("report", forHTTPHeaderField: "X-Today-Receipt")
      receipt(id, ack, replaced)
    }
    // Someone else may have signed in meanwhile.
    guard defaults?.string(forKey: "endpoint") == base, credential() == data else { return nil }
    let summary = try JSONDecoder().decode(Summary.self, from: body)
    guard summary.valid(Date()) else { return nil }
    // Only forward decoded totals, even if the server adds other fields.
    let (kept, reload) = save(summary)
    if reload { WidgetCenter.shared.reloadAllTimelines() }
    guard kept else { return nil }
    // After an app update, the goal picker works before the app has been opened. Otherwise
    // leave the ids alone, because the app may be clearing them for a sign-out.
    let ids = WidgetChoices.current.ids
    let all = WidgetChoices.next(ids, signedIn: true)
    if all != ids { defaults?.set(all, forKey: WidgetChoices.storageKey) }
    return summary
  }
}

// The app icon's n and cursor, from scripts/icon.swift, cropped to the drawing.
struct NacklyMark: View {
  let cursor: Color
  var body: some View {
    Canvas { ctx, size in
      let k = size.width / 58
      func at(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: (x - 21) * k, y: (y - 17) * k) }
      let letter = Path {
        $0.move(to: at(21, 33))
        $0.addQuadCurve(to: at(26, 28), control: at(21, 28))
        $0.addLine(to: at(27, 28))
        $0.addQuadCurve(to: at(32.4, 32.2), control: at(31.5, 28))
        $0.addCurve(to: at(44, 27), control1: at(35.4, 28.9), control2: at(39.4, 27))
        $0.addCurve(to: at(61, 45), control1: at(54.5, 27), control2: at(61, 34))
        $0.addLine(to: at(61, 67))
        $0.addQuadCurve(to: at(55, 73), control: at(61, 73))
        $0.addQuadCurve(to: at(49, 67), control: at(49, 73))
        $0.addLine(to: at(49, 47))
        $0.addCurve(to: at(41.3, 38), control1: at(49, 41.2), control2: at(46, 38))
        $0.addCurve(to: at(33, 47), control1: at(36.4, 38), control2: at(33, 41.6))
        $0.addLine(to: at(33, 67))
        $0.addQuadCurve(to: at(27, 73), control: at(33, 73))
        $0.addQuadCurve(to: at(21, 67), control: at(21, 73))
        $0.closeSubpath()
      }
      ctx.fill(letter, with: .color(.white))
      let bar = CGRect(origin: at(72, 17), size: CGSize(width: 7 * k, height: 62 * k))
      ctx.fill(Path(roundedRect: bar, cornerRadius: 2.5 * k), with: .color(cursor))
    }.aspectRatio(58 / 62, contentMode: .fit).accessibilityHidden(true)
  }
}
// Like the day view's bar, the calorie one ends with what activity added to the goal.
struct PaceBar: View {
  @Environment(\.redactionReasons) private var redacted
  let fraction, marker, added: Double
  let tint, activity: Color
  // What the bar shows, in words for VoiceOver.
  let detail: String
  init(_ s: Summary, _ t: DailyTarget, marker: Double, palette: TodayPalette) {
    let calories = t.key == "calories"
    fraction = t.total / t.amount
    added = calories ? Double(s.goals?.activity ?? 0) / t.amount : 0
    self.marker = marker
    tint = calories ? palette.calories : palette.protein
    activity = palette.protein
    detail = t.direction + ", " + t.detail(marker).replacingOccurrences(of: " · ", with: ", ")
  }
  var spoken: String {
    let share = Int((added * 100).rounded())
    return detail + ". Progress \(Int(fraction*100)) percent, pace \(Int(marker*100)) percent"
      + (added > 0
        ? ", \(share > 0 ? "\(share)" : "less than 1") percent of the goal from activity" : "")
  }
  var body: some View {
    // iOS hides private text by itself, but not what a bar shows or says.
    let hidden = redacted.contains(.privacy)
    GeometryReader { geo in
      ZStack(alignment: .leading) {
        Capsule().fill(.white.opacity(0.22))
        Group {
          Capsule().fill(activity.opacity(0.55)).frame(width: geo.size.width * added)
            .frame(maxWidth: .infinity, alignment: .trailing)
          Capsule().fill(tint).frame(width: geo.size.width * min(1, max(0, fraction)))
          Capsule().fill(.white).frame(width: 2, height: geo.size.height + 5)
            .shadow(color: .black.opacity(0.6), radius: 1).offset(
              x: max(0, geo.size.width - 2) * marker)
        }.opacity(hidden ? 0 : 1)
      }.frame(height: geo.size.height)
    }.frame(height: 8).accessibilityElement().accessibilityLabel(hidden ? "Progress hidden" : spoken)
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
