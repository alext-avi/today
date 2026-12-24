import Security
import SwiftUI
import WidgetKit

private let group = "group.com.alexanderjthomas.today"
struct Goals: Codable {
  let calories: Int
  let protein: Double
}
struct Summary: Codable {
  let day, zone, asOf: String
  let calories: Int
  let protein: Double
  let goals: Goals?
  var calendar: Calendar {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: zone) ?? .current
    return c
  }
  func valid(_ date: Date) -> Bool {
    let d = calendar.dateComponents([.year, .month, .day], from: date)
    return day == String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
  }
}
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
  func cached() -> Summary? {
    guard let json = UserDefaults(suiteName: group)?.string(forKey: "today") else { return nil }
    return try? JSONDecoder().decode(Summary.self, from: Data(json.utf8))
  }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(
      context.isPreview ? placeholder(in: context) : Entry(date: Date(), summary: cached()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    Task {
      let fresh = try? await fetch()
      let s = fresh ?? cached()
      let now = Date()
      let calendar = s?.calendar ?? .current
      let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
      let entries = [Entry(date: now, summary: s), Entry(date: midnight, summary: nil)]
      completion(
        Timeline(entries: entries, policy: .after(min(midnight, now.addingTimeInterval(1200)))))
    }
  }
  private func allowsEndpoint(_ url: URL) -> Bool {
    #if targetEnvironment(simulator)
      if ["http://127.0.0.1:4187/v1/widget", "http://127.0.0.1:4189/v1/widget"].contains(url.absoluteString) { return true }
    #endif
    return url.scheme == "https"
  }
  func fetch() async throws -> Summary? {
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
    var req = URLRequest(url: url, timeoutInterval: 7)
    req.setValue(
      "Bearer " + String(decoding: data, as: UTF8.self), forHTTPHeaderField: "Authorization")
    let (body, response) = try await URLSession.shared.data(for: req)
    guard (response as? HTTPURLResponse)?.statusCode == 200,
      defaults?.string(forKey: "endpoint") == base
    else { return nil }
    let summary = try JSONDecoder().decode(Summary.self, from: body)
    defaults?.set(String(decoding: body, as: UTF8.self), forKey: "today")
    return summary
  }
}
struct TodayView: View {
  let entry: Entry
  @Environment(\.widgetFamily) var family
  func metric(_ value: Double, _ goal: Double, _ label: String, _ tint: Color) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Text("\(Int(abs(goal-value).rounded())) " + label + (goal >= value ? " left" : " over")).font(
        .system(.headline, design: .rounded, weight: .bold)
      ).minimumScaleFactor(0.65).lineLimit(1)
      ProgressView(value: min(value / goal, 1)).tint(tint)
      if family == .systemMedium {
        Text("\(Int(value)) of \(Int(goal))").font(.caption).foregroundStyle(.secondary)
      }
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 2) {
        HStack(spacing: 4) {
          Image(systemName: "sun.max.fill")
          Text("Today")
        }.font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.75)
        Spacer(minLength: 2)
        if let iso = entry.summary?.asOf,
          let time = try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        {
          Text(time, style: .time).font(.caption2).lineLimit(1).minimumScaleFactor(0.75)
        }
      }
      if let s = entry.summary, s.day.isEmpty || s.valid(entry.date), let g = s.goals {
        let layout =
          family == .systemMedium
          ? AnyLayout(HStackLayout(spacing: 18)) : AnyLayout(VStackLayout(spacing: 10))
        layout {
          metric(
            Double(s.calories), Double(g.calories), "kcal",
            Color(red: 0.94, green: 0.68, blue: 0.32))
          metric(s.protein, g.protein, "g protein", .mint)
        }
      } else {
        Text("Open Today to refresh your goals.").font(.subheadline)
      }
    }.foregroundStyle(.white).privacySensitive().containerBackground(
      Color(red: 0.06, green: 0.23, blue: 0.20), for: .widget)
  }
}
@main struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayWidget", provider: Provider()) { TodayView(entry: $0) }
      .configurationDisplayName("Today").description("Calories and protein left today.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
