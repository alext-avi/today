import ExpoModulesCore
import HealthKit
import WidgetKit

private let active = HKQuantityType(.activeEnergyBurned)
private let energy = HKQuantityType(.dietaryEnergyConsumed)
private let protein = HKQuantityType(.dietaryProtein)

public final class TodayModule: Module {
  private let store = HKHealthStore()

  public func definition() -> ModuleDefinition {
    Name("TodayNative")
    OnCreate { WatchLink.shared.publish() }

    AsyncFunction("registerPush") { () async throws -> String in
      try await TodayPushDelegate.register()
    }
    Function("slotAlertsEnabled") { MealReminders.enabled }
    AsyncFunction("enableSlotAlerts") { (enabled: Bool) async throws -> Bool in
      try await MealReminders.enable(enabled)
    }
    AsyncFunction("syncSlotAlerts") { (json: String) async throws in
      if MealReminders.enabled { try await MealReminders.sync(json) }
    }

    AsyncFunction("authorize") { (export: Bool) async throws in
      guard HKHealthStore.isHealthDataAvailable() else { throw TodayError.unavailable }
      let write: Set<HKSampleType> = export ? [energy, protein] : []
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
      (id: String, iso: String, kcal: Double, grams: Double, revision: Int, removed: Bool)
        async throws in
      let parser = ISO8601DateFormatter()
      parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
      guard let date = parser.date(from: iso) else { throw TodayError.invalidDate }
      var samples = [HKQuantitySample]()
      for (type, unit, value) in [
        (energy, HKUnit.kilocalorie(), kcal), (protein, HKUnit.gram(), grams),
      ] {
        guard self.store.authorizationStatus(for: type) == .sharingAuthorized else {
          throw TodayError.unavailable
        }
        let identifier = "today." + id + "." + type.identifier
        if removed {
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
              type: type, quantity: HKQuantity(unit: unit, doubleValue: value), start: date,
              end: date, metadata: meta))
        }
      }
      if !samples.isEmpty { try await self.store.save(samples) }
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

    AsyncFunction("snapshot") { (json: String, endpoint: String, token: String) throws in
      guard let defaults = UserDefaults(suiteName: group) else { throw TodayError.unavailable }
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword, kSecAttrAccessGroup as String: group,
        kSecAttrService as String: "TodayWidget", kSecAttrAccount as String: "summary",
      ]
      SecItemDelete(query as CFDictionary)
      defaults.removeObject(forKey: "today")
      defaults.removeObject(forKey: "endpoint")
      defer {
        WidgetCenter.shared.reloadAllTimelines()
        WatchLink.shared.publish()
      }
      if !json.isEmpty {
        defaults.set(json, forKey: "today")
        defaults.set(endpoint, forKey: "endpoint")
        var item = query
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
          throw TodayError.unavailable
        }
      }
    }
  }
}
private enum TodayError: Error { case unavailable, invalidDate }
