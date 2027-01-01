#if os(iOS)
  import Foundation
  import Security
  import WidgetKit
  internal import TodayNative

  struct VoiceClient {
    private let connection: VoiceConnection
    private let defaults = UserDefaults(suiteName: group)
    init() throws {
      connection = try Self.current()
    }
    private static func current() throws -> VoiceConnection {
      let defaults = UserDefaults(suiteName: group)
      guard let endpoint = defaults?.string(forKey: "endpoint"), let url = URL(string: endpoint)
      else { throw MealVoiceError.connect }
      #if targetEnvironment(simulator)
        let demo = ["http://127.0.0.1:4187", "http://127.0.0.1:4189"].contains(endpoint)
      #else
        let demo = false
      #endif
      guard demo || url.scheme == "https" else { throw MealVoiceError.connect }
      func credential(_ service: String) throws -> String {
        let query: [String: Any] = [
          kSecClass as String: kSecClassGenericPassword,
          kSecAttrService as String: service,
          kSecAttrAccount as String: endpoint, kSecReturnData as String: true,
        ]
        var item: CFTypeRef?
        guard defaults?.string(forKey: "endpoint") == endpoint,
          SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let key = item as? Data
        else { throw MealVoiceError.connect }
        return String(decoding: key, as: UTF8.self)
      }
      return try VoiceConnection(
        endpoint: endpoint, logKey: credential("TodayVoiceLog"),
        favoriteKey: credential("TodayVoiceFavorites"))
    }
    private func request(_ command: VoiceRequest?) async throws -> Data {
      let route = command?.route ?? "voice_menu"
      let edit = command?.action != nil
      var key = edit ? connection.favoriteKey : connection.logKey
      if route == "voice_both" { key += "." + connection.logKey }
      guard let url = URL(string: connection.endpoint + "/v1/" + route) else {
        throw MealVoiceError.connect
      }
      var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
      req.httpMethod = "POST"
      req.httpBody = try command.map { try JSONEncoder().encode($0) } ?? Data("{}".utf8)
      req.setValue(
        "Bearer " + key, forHTTPHeaderField: "Authorization")
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.setValue("siri", forHTTPHeaderField: "X-Today-Source")
      let operation = edit ? "favorite" : "meal"
      var status = 503
      var sent = false
      defer { noteOutcome("siri", operation, status) }
      // Repeat the same encoded request only for replay-safe logs.
      for attempt in 0...1 {
        try Task.checkCancellation()
        try connection.validate(Self.current(), sent: sent)
        do {
          sent = command != nil
          let (bytes, response) = try await URLSession.shared.data(for: req)
          try connection.validate(Self.current(), sent: sent)
          switch (response as? HTTPURLResponse)?.statusCode {
          case 200:
            status = 200
            return bytes
          case 401: throw attempt == 0 ? MealVoiceError.connect : MealVoiceError.uncertain
          case 409: throw MealVoiceError.changed
          case 400: throw MealVoiceError.amount
          default: break
          }
        } catch let error as URLError {
          if error.code == .cancelled { throw CancellationError() }
        }
        if command?.id == nil || attempt == 1 { break }
      }
      throw command == nil ? MealVoiceError.offline : MealVoiceError.uncertain
    }
    func menu() async throws -> VoiceMenu {
      try JSONDecoder().decode(VoiceMenu.self, from: await request(nil))
    }
    func submit(_ cmd: VoiceRequest, slotName: String?, favoriteFood: VoiceFood?) async throws -> String {
      let data = try await request(cmd)
      if cmd.action != nil {
        if #available(iOS 16, *) { TodayShortcuts.updateAppShortcutParameters() }
      }
      guard cmd.id != nil else {
        return cmd.action == "remove"
          ? "Favorite removed. Logged meals are unchanged." : "Favorite saved. No meal was logged."
      }
      guard let summary = try? JSONDecoder().decode(Summary.self, from: data),
        let receipt = try? JSONDecoder().decode(VoiceReceipt.self, from: data),
        summary.day == cmd.day
      else { throw MealVoiceError.uncertain }
      try VoiceSync.withSnapshot {
        try connection.validate(Self.current(), sent: true)
        // Only the decoded totals may cross into the shared widget and Watch store.
        let previous = SummaryStore().cached()
        let filled = receipt.slot(for: cmd.slotId) == nil ? nil : slotName
        let meal = cmd.food ?? favoriteFood
        let updated = summary.keepingReminders(from: previous, filling: filled,
          addedCalories: meal?.calories ?? 0, addedProtein: meal?.nutrients["protein"] ?? 0)
        if let json = try? JSONEncoder().encode(updated), summary.valid(Date()),
          previous.map({ $0.asOf <= summary.asOf }) ?? true
        {
          defaults?.set(String(decoding: json, as: UTF8.self), forKey: "today")
          WidgetCenter.shared.reloadAllTimelines()
        }
      }
      await VoiceSync.publish(slot: receipt.slot(for: cmd.slotId), day: cmd.day)
      let success = cmd.action == "both" ? "Logged and saved as a favorite." : "Meal logged."
      guard let goal = summary.goals else { return success }
      let left = goal.calories - summary.calories
      if goal.calorieDirection == "min" && left <= 0 { return success + " Calorie minimum met." }
      return success + " \(abs(left)) calories " + (left < 0 ? "over your limit." : "remaining.")
    }
  }

  @objc(TodayFavoriteIndex) final class TodayFavoriteIndex: NSObject, VoiceIndex {
    static func refresh() {
      if #available(iOS 16, *) { TodayShortcuts.updateAppShortcutParameters() }
    }
  }
#endif
