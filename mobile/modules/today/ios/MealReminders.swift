import Foundation
import CryptoKit
import UserNotifications

// Only this phone can opt in. The server supplies the schedule, never permission.
enum MealReminders {
  private static let enabledKey = "today.slotNotifications"
  private static let prefix = "today.slot."
  private static let center = UNUserNotificationCenter.current()

  struct Schedule: Decodable {
    struct Slot: Decodable {
      let id, name, remindAt: String
      let remind: Bool
      let count: Int
    }
    let zone, day: String
    let slots: [Slot]
  }

  static var enabled: Bool { UserDefaults.standard.bool(forKey: enabledKey) }

  static func enable(_ value: Bool) async throws -> Bool {
    if value {
      guard try await center.requestAuthorization(options: [.alert, .sound]) else { return false }
    }
    UserDefaults.standard.set(value, forKey: enabledKey)
    if !value { try await sync("") }
    return true
  }

  static func logged(slot: String, day: String) async {
    let id = prefix + slot + "." + day
    center.removePendingNotificationRequests(withIdentifiers:[id])
    // APNs assigns its own request identifiers. Match our payload instead.
    let digest = Data(SHA256.hash(data: Data((day + "/" + slot).utf8))).base64EncodedString()
    let remote = await center.deliveredNotifications().compactMap { notification -> String? in
      let request = notification.request
      let tag = request.content.userInfo["todayReminder"]
      let legacy = tag as? [String: String]
      guard tag as? String == digest || (legacy?["slot"] == slot && legacy?["day"] == day)
        else { return nil }
      return request.identifier
    }
    center.removeDeliveredNotifications(withIdentifiers: [id] + remote)
  }

  static func sync(_ json: String) async throws {
    let existing = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(prefix) }
    var wanted = [String: UNNotificationRequest]()
    if enabled && !json.isEmpty {
      let schedule = try JSONDecoder().decode(Schedule.self, from: Data(json.utf8))
      guard let zone = TimeZone(identifier: schedule.zone) else { return }
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = zone
      let now = Date()
      // At most 12 slots x 5 dates. Use local calendar dates across DST changes.
      for offset in 0..<5 {
        guard let day = calendar.date(byAdding: .day, value: offset, to: now) else { continue }
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        let stamp = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        for slot in schedule.slots where slot.remind {
          if stamp == schedule.day && slot.count > 0 { continue }
          let hm = slot.remindAt.split(separator: ":").compactMap { Int($0) }
          guard hm.count == 2, let date = calendar.date(bySettingHour: hm[0], minute: hm[1], second: 0, of: day),
            calendar.isDate(date, inSameDayAs: day), date > now else { continue }
          let id = prefix + slot.id + "." + stamp
          let content = UNMutableNotificationContent()
          content.title = "nackly"
          content.body = "Have you logged \(slot.name) yet?"
          content.sound = .default
          var components = calendar.dateComponents([.year,.month,.day,.hour,.minute], from: date)
          components.timeZone = zone
          let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
          wanted[id] = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
        }
      }
    }
    center.removePendingNotificationRequests(withIdentifiers: existing.map(\.identifier).filter { wanted[$0] == nil })
    for request in wanted.values {
      if existing.contains(where: { $0.identifier == request.identifier &&
        $0.content.title == request.content.title &&
        $0.content.body == request.content.body &&
        ($0.trigger as? UNCalendarNotificationTrigger)?.dateComponents == (request.trigger as? UNCalendarNotificationTrigger)?.dateComponents }) { continue }
      try await center.add(request)
    }
    let delivered = await center.deliveredNotifications()
    let active = try? JSONDecoder().decode(Schedule.self, from: Data(json.utf8))
    let keep = Set(active?.slots.filter { $0.remind && $0.count == 0 }.map { prefix + $0.id + "." + (active?.day ?? "") } ?? [])
    center.removeDeliveredNotifications(withIdentifiers: delivered.map { $0.request.identifier }.filter { $0.hasPrefix(prefix) && !keep.contains($0) })
  }
}
