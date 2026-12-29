import ExpoModulesCore
import HealthKit
import UserNotifications
import WidgetKit

private let active = HKQuantityType(.activeEnergyBurned)
private let energy = HKQuantityType(.dietaryEnergyConsumed)
private let dietary: [NutrientKey: HKQuantityType] = [
  .calories: energy, .protein: HKQuantityType(.dietaryProtein),
  .fat: HKQuantityType(.dietaryFatTotal), .carbohydrate: HKQuantityType(.dietaryCarbohydrates),
  .fiber: HKQuantityType(.dietaryFiber), .saturatedFat: HKQuantityType(.dietaryFatSaturated),
  .sugar: HKQuantityType(.dietarySugar), .sodium: HKQuantityType(.dietarySodium),
  .potassium: HKQuantityType(.dietaryPotassium), .iron: HKQuantityType(.dietaryIron),
  .calcium: HKQuantityType(.dietaryCalcium), .vitaminD: HKQuantityType(.dietaryVitaminD),
]

public final class TodayModule: Module {
  private let store = HKHealthStore()

  public func definition() -> ModuleDefinition {
    Name("TodayNative")
    OnCreate { WatchLink.shared.publish() }

    AsyncFunction("registerPush") { () async throws -> String in
      try await TodayPushDelegate.register()
    }
    AsyncFunction("unregisterPush") { () async in
      await TodayPushDelegate.unregister()
      UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }
    Function("slotAlertsEnabled") { MealReminders.enabled }
    AsyncFunction("enableSlotAlerts") { (enabled: Bool) async throws -> Bool in
      try await MealReminders.enable(enabled)
    }
    AsyncFunction("syncSlotAlerts") { (json: String) async throws in
      if MealReminders.enabled { try await MealReminders.sync(json) }
    }

    AsyncFunction("authorize") { (export: Bool, nutrients: [String]) async throws in
      guard HKHealthStore.isHealthDataAvailable() else { throw TodayError.unavailable }
      let write: Set<HKSampleType> =
        export
        ? Set<HKSampleType>(
          nutrients.compactMap { NutrientKey(rawValue: $0).flatMap { dietary[$0] } }
        ).union([energy]) : []
      try await self.store.requestAuthorization(toShare: write, read: export ? [] : [active])
      if export
        && !write.allSatisfy({ self.store.authorizationStatus(for: $0) == .sharingAuthorized })
      {
        throw TodayError.unavailable
      }
    }

    AsyncFunction("activity") { (zone: String) async throws -> Double? in
      guard #available(iOS 15.4, *) else { return nil }
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = TimeZone(identifier: zone) ?? .current
      let now = Date()
      let range = HKQuery.predicateForSamples(withStart: calendar.startOfDay(for: now), end: now)
      let query = HKStatisticsQueryDescriptor(
        predicate: .quantitySample(type: active, predicate: range), options: .cumulativeSum)
      let result = try await query.result(for: self.store)
      return result?.sumQuantity()?.doubleValue(for: .kilocalorie())
    }

    AsyncFunction("exportMeal") {
      (
        sync: String, iso: String, kcal: Double, nutrients: [String: Double], revision: Int,
        removed: Bool
      )
        async throws in
      let parser = ISO8601DateFormatter()
      parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
      guard let date = parser.date(from: iso) else { throw TodayError.invalidDate }
      var samples = [HKQuantitySample]()
      var values = nutrients
      values["calories"] = kcal
      let newTypes = Set<HKSampleType>(
        dietary.compactMap { key, type in
          !removed && values[key.rawValue] != nil
            && self.store.authorizationStatus(for: type) == .notDetermined ? type : nil
        })
      if !newTypes.isEmpty {
        try await self.store.requestAuthorization(toShare: newTypes, read: [])
      }
      var denied = false
      for (key, type) in dietary {
        let value = values[key.rawValue]
        let auth = self.store.authorizationStatus(for: type)
        if auth != .sharingAuthorized {
          // A revoked grant must not silently acknowledge a pending deletion.
          // Never request access just to remove a sample.
          if value != nil && (!removed || auth == .sharingDenied) { denied = true }
          continue
        }
        let unit: HKUnit
        switch key.unit {
        case "kcal": unit = .kilocalorie()
        case "mg": unit = .gramUnit(with: .milli)
        case "µg": unit = .gramUnit(with: .micro)
        default: unit = .gram()
        }
        let identifier = "today." + sync + "." + type.identifier
        if removed || value == nil {
          let predicate = HKQuery.predicateForObjects(
            withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: [identifier])
          _ = try await self.store.deleteObjects(of: type, predicate: predicate)
        } else {
          // HealthKit replaces the prior version when the sync identifier is unchanged.
          let meta: [String: Any] = [
            HKMetadataKeySyncIdentifier: identifier, HKMetadataKeySyncVersion: revision,
          ]
          samples.append(
            HKQuantitySample(
              type: type, quantity: HKQuantity(unit: unit, doubleValue: value!), start: date,
              end: date, metadata: meta))
        }
      }
      if !samples.isEmpty { try await self.store.save(samples) }
      if denied { throw TodayError.unavailable }
    }

    AsyncFunction("outcomes") { () -> [[String: Any]] in
      let defaults = UserDefaults(suiteName: group)
      return defaults?.dictionaryRepresentation().compactMap { key, value in
        key.hasPrefix("diag.") ? value as? [String: Any] : nil
      } ?? []
    }
    AsyncFunction("acknowledge") { (through: Double) in
      guard let defaults = UserDefaults(suiteName: group) else { return }
      for (key, value) in defaults.dictionaryRepresentation() where key.hasPrefix("diag.") {
        if let event = value as? [String: Any], let at = event["at"] as? NSNumber,
          at.doubleValue <= through
        {
          defaults.removeObject(forKey: key)
        }
      }
    }
    AsyncFunction("setTheme") { (name: String) in
      guard ["Forest", "Coast", "Midnight"].contains(name),
        let defaults = UserDefaults(suiteName: group), defaults.string(forKey: "appearance") != name
      else { return }
      defaults.set(name, forKey: "appearance")
      WidgetCenter.shared.reloadAllTimelines()
      WatchLink.shared.publish()
    }

    Function("voiceEstimates") { UserDefaults.standard.bool(forKey: "voiceEstimates") }
    Function("setVoiceEstimates") { (enabled: Bool) in
      UserDefaults.standard.set(enabled, forKey: "voiceEstimates")
    }
    AsyncFunction("snapshot") {
      (
        json: String, endpoint: String, token: String, targetsToken: String, logToken: String,
        favoriteToken: String, fingerprint: String
      ) throws in
      VoiceSync.snapshotLock.lock()
      defer { VoiceSync.snapshotLock.unlock() }
      guard let defaults = UserDefaults(suiteName: group) else { throw TodayError.unavailable }
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword, kSecAttrAccessGroup as String: group,
        kSecAttrService as String: "TodayWidget", kSecAttrAccount as String: "summary",
      ]
      let credentials = [
        ("TodayTargets", targetsToken), ("TodayVoiceLog", logToken),
        ("TodayVoiceFavorites", favoriteToken),
      ]
      let queries: [[String: Any]] =
        credentials.map { service, _ in
          [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        } + [query]
      var existing: CFTypeRef?
      var lookup = query
      lookup[kSecReturnData as String] = true
      let sameSession = !json.isEmpty && defaults.string(forKey: "endpoint") == endpoint
        && SecItemCopyMatching(lookup as CFDictionary, &existing) == errSecSuccess
        && (existing as? Data) == Data(token.utf8)
      if !sameSession { defaults.removeObject(forKey: WidgetChoices.storageKey) }
      defaults.removeObject(forKey: "today")
      defaults.removeObject(forKey: "endpoint")
      defer {
        WidgetCenter.shared.reloadAllTimelines()
        WatchLink.shared.publish()
      }
      let statuses = queries.map { SecItemDelete($0 as CFDictionary) }
      guard statuses.allSatisfy({ $0 == errSecSuccess || $0 == errSecItemNotFound }) else {
        throw TodayError.unavailable
      }
      if !json.isEmpty {
        for (i, base) in queries.enumerated() {
          var item = base
          let shared = i == credentials.count
          if !shared { item[kSecAttrAccount as String] = endpoint }
          item[kSecValueData as String] = Data((shared ? token : credentials[i].1).utf8)
          item[kSecAttrAccessible as String] =
            shared
            ? kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            : kSecAttrAccessibleWhenUnlockedThisDeviceOnly
          guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
            for q in queries { SecItemDelete(q as CFDictionary) }
            throw TodayError.unavailable
          }
        }
        if defaults.dictionary(forKey: WidgetChoices.storageKey) == nil {
          defaults.set(WidgetChoices.fresh(), forKey: WidgetChoices.storageKey)
        }
        defaults.set(json, forKey: "today")
        defaults.set(endpoint, forKey: "endpoint")
      }
      if UserDefaults.standard.string(forKey: "favoriteNamesHash") != fingerprint {
        UserDefaults.standard.set(fingerprint, forKey: "favoriteNamesHash")
        // The AppShortcutsProvider lives in the app executable, outside this pod.
        (NSClassFromString("TodayFavoriteIndex") as? VoiceIndex.Type)?.refresh()
      }
    }
  }
}
private enum TodayError: Error { case unavailable, invalidDate }

@objc public protocol VoiceIndex { static func refresh() }

public enum VoiceSync {
  // Credential checks and cache writes share the account switch lock.
  fileprivate static let snapshotLock = NSLock()
  public static func withSnapshot<T>(_ update: () throws -> T) rethrows -> T {
    snapshotLock.lock()
    defer { snapshotLock.unlock() }
    return try update()
  }
  public static func publish(slot: String?, day: String) async {
    WatchLink.shared.publish()
    if let slot { await MealReminders.logged(slot: slot, day: day) }
  }
}
