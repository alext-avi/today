import CryptoKit
import Foundation

// Runs after Maestro on the disposable simulator. Only the loopback demo is reachable.
@main
struct VoiceSmoke {
  static func post(_ command: VoiceRequest? = nil) async throws -> Data {
    let action = command?.route ?? "voice_menu"
    func token(_ scope: String) -> String {
      SHA256.hash(data: Data((scope + ":demo").utf8)).map { String(format: "%02x", $0) }.joined()
    }
    let key =
      action == "voice_both"
      ? token("voice-favorite") + "." + token("voice-log")
      : token(action == "voice_favorite" ? "voice-favorite" : "voice-log")
    var req = URLRequest(url: URL(string: "http://127.0.0.1:4187/v1/" + action)!)
    req.httpMethod = "POST"
    req.httpBody = try command.map { try JSONEncoder().encode($0) } ?? Data("{}".utf8)
    req.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
    let (data, response) = try await URLSession.shared.data(for: req)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw MealVoiceError.uncertain }
    return data
  }
  static func menu() async throws -> VoiceMenu {
    try JSONDecoder().decode(VoiceMenu.self, from: await post())
  }
  static func main() async throws {
    let day = try await menu().day
    let draft = try VoiceFood(
      description: "Demo oats", serving: "1 bowl", calories: 340, estimated: false,
      nutrients: ["fiber": 3]
    ).checked()
    _ = try await post(
      VoiceRequest(day: day, food: draft, action: "create", name: "Demo breakfast"))
    let choices = try await menu()
    let (portion, lunch) = try choices.split("Demo breakfast for LUNCH", explicit: nil)
    precondition(portion == "Demo breakfast")
    guard let favorite = choices.matching("demo breakfast").first, let lunch else {
      throw MealVoiceError.missing
    }
    precondition(favorite.food.nutrients["protein"] == nil)
    let log = VoiceRequest.log(day: day, slot: lunch.id, favorite: favorite)
    struct Totals: Decodable { let calories: Int }
    for _ in 0..<2 {
      let result = try JSONDecoder().decode(Totals.self, from: await post(log))
      precondition(result.calories == 340)
    }
    _ = try await post(
      VoiceRequest(
        day: day, saved: favorite.ref, food: draft, action: "replace", name: "Morning oats"))
    let renamed = try await menu()
    guard let updated = renamed.matching("Morning oats").first else { throw MealVoiceError.missing }
    _ = try await post(VoiceRequest(day: day, saved: updated.ref, action: "remove"))
    let removed = try await menu()
    precondition(removed.matching("Morning oats").isEmpty)
    let combined = VoiceRequest.log(day: day, slot: nil, food: draft, saveAs: "Demo oats")
    let total = try JSONDecoder().decode(Totals.self, from: await post(combined))
    precondition(total.calories == 680)
    print("Simulator Siri payload and favorite lifecycle checks passed")
  }
}
