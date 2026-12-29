import Foundation

// Captured before fetching the menu and retained through confirmation and retry.
struct VoiceConnection: Equatable {
  let endpoint, logKey, favoriteKey: String

  // A write that may have reached the server must never read as a failed connection.
  func validate(_ current: @autoclosure () throws -> VoiceConnection, sent: Bool = false) throws {
    guard (try? current()) == self else {
      throw sent ? MealVoiceError.uncertain : MealVoiceError.connect
    }
  }
}

struct VoiceReceipt: Decodable {
  let confirmedSlotId: String?
  func slot(for requested: String?) -> String? {
    confirmedSlotId == requested ? requested : nil
  }
}

enum MealVoiceError: LocalizedError {
  case connect, changed, uncertain, offline, amount, slot, missing, several
  var errorDescription: String? {
    switch self {
    case .connect: return "Unlock your iPhone and open Today to connect."
    case .changed: return "Check the date and favorite in Today before trying again."
    case .uncertain: return "I couldn't verify that change. Check Today before trying again."
    case .offline: return "I couldn't reach Today. Check your connection."
    case .amount: return "Check the portion, calories and protein, then try again."
    case .slot: return "I couldn't match that meal slot. Check your slot names in Today."
    case .several:
      return "That favorite has several foods. Change them from Claude or ChatGPT."
    case .missing: return "I couldn't find that favorite. Ask to list your favorites in Today."
    }
  }
}

struct VoiceFood: Codable, Sendable {
  var description, serving: String
  var calories: Int
  var estimated: Bool
  var nutrients: [String: Double]
  var spoken: String {
    let protein =
      nutrients["protein"].map {
        let amount = spokenQuantity($0, "g")
        // "1", "about 1" and "less than 1", but not "21".
        return ", \(amount) \(" \(amount)".hasSuffix(" 1") ? "gram" : "grams") of protein"
      } ?? ""
    return "\(description), \(serving), \(estimated ? "about " : "")\(calories) calories\(protein)"
  }
  func checked() throws -> Self {
    guard !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      !serving.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      description.utf16.count <= 160, serving.utf16.count <= 160, (0...50000).contains(calories),
      nutrients.values.allSatisfy({
        $0.isFinite && $0 >= 0 && $0 <= 1_000_000 && ($0 * 1000).rounded() / 1000 == $0
      })
    else { throw MealVoiceError.amount }
    return self
  }
}
struct FavoriteRef: Codable, Sendable { let name, version: String }
struct VoiceFavorite: Decodable, Sendable {
  let name, version: String
  // The slot it is usually logged to. Read it back before using it.
  var slotId: String? = nil
  // Holds separate foods. The portion below is their total, so it can't be edited.
  var several: Bool? = nil
  let food: VoiceFood
  var ref: FavoriteRef { FavoriteRef(name: name, version: version) }
}
struct VoiceMenu: Decodable, Sendable {
  struct Slot: Decodable, Sendable { let id, name: String }
  let day: String
  let favorites: [VoiceFavorite]
  let slots: [Slot]
  func matching(_ text: String) -> [VoiceFavorite] {
    let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let exact = favorites.filter { $0.name.localizedCaseInsensitiveCompare(query) == .orderedSame }
    return exact.isEmpty ? favorites.filter { $0.name.localizedStandardContains(query) } : exact
  }
  // Only attach a slot when the user explicitly names it, never from the clock.
  func split(_ description: String, explicit: String?) throws -> (String, Slot?) {
    if let explicit, !explicit.isEmpty { return (description, try slot(explicit)) }
    if let range = description.range(of: " for ", options: [.caseInsensitive, .backwards]) {
      let name = String(description[range.upperBound...])
      if let match = try? slot(name), range.lowerBound != description.startIndex {
        return (String(description[..<range.lowerBound]), match)
      }
    }
    return (description, nil)
  }
  func slot(_ text: String?, for favorite: VoiceFavorite) throws -> Slot? {
    try slot(text) ?? slots.first { $0.id == favorite.slotId }
  }
  func slot(_ text: String?) throws -> Slot? {
    guard let text, !text.isEmpty else { return nil }
    let matches = slots.filter {
      $0.name.localizedCaseInsensitiveCompare(text.trimmingCharacters(in: .whitespacesAndNewlines))
        == .orderedSame
    }
    guard matches.count == 1 else { throw MealVoiceError.slot }
    return matches[0]
  }
}
struct VoiceRequest: Encodable, Sendable {
  let day: String
  var id: String? = nil
  var slotId: String? = nil
  var saved: FavoriteRef? = nil
  var food: VoiceFood? = nil
  var action: String? = nil
  var name: String? = nil
  var route: String {
    action == nil ? "voice_log" : action == "both" ? "voice_both" : "voice_favorite"
  }
  static func log(day: String, slot: String?, favorite: VoiceFavorite) -> Self {
    Self(day: day, id: UUID().uuidString, slotId: slot, saved: favorite.ref)
  }
  static func log(day: String, slot: String?, food: VoiceFood, saveAs: String?) -> Self {
    Self(
      day: day, id: UUID().uuidString, slotId: slot, food: food,
      action: saveAs == nil ? nil : "both", name: saveAs)
  }
}
