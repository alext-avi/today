#if os(iOS)
  import Foundation
  import Security
  import WidgetKit
  internal import TodayNative

  struct VoiceClient {
    let base: String
    private let defaults = UserDefaults(suiteName: group)
    init() throws {
      guard let endpoint = defaults?.string(forKey: "endpoint"), let url = URL(string: endpoint)
      else { throw MealVoiceError.connect }
      #if targetEnvironment(simulator)
        let demo = ["http://127.0.0.1:4187", "http://127.0.0.1:4189"].contains(endpoint)
      #else
        let demo = false
      #endif
      guard demo || url.scheme == "https" else { throw MealVoiceError.connect }
      base = endpoint
    }
    private func request(_ command: VoiceRequest?) async throws -> Data {
      let route = command?.route ?? "voice_menu"
      let edit = command?.action != nil
      func credential(_ service: String) throws -> String {
        let query: [String: Any] = [
          kSecClass as String: kSecClassGenericPassword,
          kSecAttrService as String: service,
          kSecAttrAccount as String: base, kSecReturnData as String: true,
        ]
        var item: CFTypeRef?
        guard defaults?.string(forKey: "endpoint") == base,
          SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let key = item as? Data
        else { throw MealVoiceError.connect }
        return String(decoding: key, as: UTF8.self)
      }
      var key = try credential(edit ? "TodayVoiceFavorites" : "TodayVoiceLog")
      if route == "voice_both" { key += "." + (try credential("TodayVoiceLog")) }
      guard let url = URL(string: base + "/v1/" + route) else { throw MealVoiceError.connect }
      var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
      req.httpMethod = "POST"
      req.httpBody = try command.map { try JSONEncoder().encode($0) } ?? Data("{}".utf8)
      req.setValue(
        "Bearer " + key, forHTTPHeaderField: "Authorization")
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.setValue("siri", forHTTPHeaderField: "X-Today-Source")
      let operation = edit ? "favorite" : "meal"
      var status = 503
      defer { noteOutcome("siri", operation, status) }
      // Repeat the same encoded request only for replay-safe logs.
      for attempt in 0...1 {
        try Task.checkCancellation()
        do {
          let (bytes, response) = try await URLSession.shared.data(for: req)
          guard defaults?.string(forKey: "endpoint") == base else { throw MealVoiceError.connect }
          switch (response as? HTTPURLResponse)?.statusCode {
          case 200:
            status = 200
            return bytes
          case 401: throw MealVoiceError.connect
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
    func submit(_ cmd: VoiceRequest) async throws -> String {
      let data = try await request(cmd)
      if cmd.action != nil {
        if #available(iOS 16, *) { TodayShortcuts.updateAppShortcutParameters() }
      }
      guard cmd.id != nil else {
        return cmd.action == "remove"
          ? "Favorite removed. Logged meals are unchanged." : "Favorite saved. No meal was logged."
      }
      guard let summary = try? JSONDecoder().decode(Summary.self, from: data),
        summary.day == cmd.day
      else { throw MealVoiceError.uncertain }
      // Only the decoded totals may cross into the shared widget and Watch store.
      if let json = try? JSONEncoder().encode(summary), summary.valid(Date()),
        SummaryStore().cached().map({ $0.asOf <= summary.asOf }) ?? true
      {
        defaults?.set(String(decoding: json, as: UTF8.self), forKey: "today")
        WidgetCenter.shared.reloadAllTimelines()
      }
      VoiceSync.publish(slot: cmd.slotId, day: cmd.day)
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
