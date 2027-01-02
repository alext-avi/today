import ExpoModulesCore
import HealthKit
import UserNotifications
import WidgetKit

let active = HKQuantityType(.activeEnergyBurned)
private let energy = HKQuantityType(.dietaryEnergyConsumed)
private let dietary: [NutrientKey: HKQuantityType] = [
  .calories: energy, .protein: HKQuantityType(.dietaryProtein),
  .fat: HKQuantityType(.dietaryFatTotal), .carbohydrate: HKQuantityType(.dietaryCarbohydrates),
  .fiber: HKQuantityType(.dietaryFiber), .saturatedFat: HKQuantityType(.dietaryFatSaturated),
  .sugar: HKQuantityType(.dietarySugar), .sodium: HKQuantityType(.dietarySodium),
  .potassium: HKQuantityType(.dietaryPotassium), .iron: HKQuantityType(.dietaryIron),
  .calcium: HKQuantityType(.dietaryCalcium), .vitaminD: HKQuantityType(.dietaryVitaminD),
]

// Downhill skiing is left out, because a lift and gravity do much of the distance.
private let distances: Set<HKWorkoutActivityType> = [
  .running, .walking, .hiking, .cycling, .handCycling, .swimming, .rowing, .paddleSports,
  .crossCountrySkiing, .skatingSports, .wheelchairWalkPace, .wheelchairRunPace,
]
private func hasDistance(_ workout: HKWorkout) -> Bool {
  if #available(iOS 16.0, *), workout.workoutActivityType == .swimBikeRun { return true }
  return distances.contains(workout.workoutActivityType)
}
private func activeCalories(of workout: HKWorkout) -> Double? {
  guard #available(iOS 16.0, *) else { return nil }
  return workout.statistics(for: active)?.sumQuantity()?.doubleValue(for: .kilocalorie())
}
func readActivity(_ store: HKHealthStore, zone: String) async throws -> [String: Double]? {
  guard #available(iOS 15.4, *) else { return nil }
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = TimeZone(identifier: zone) ?? .current
  let now = Date()
  let day = DateInterval(start: calendar.startOfDay(for: now), end: now)
  // iOS throws when it was never asked about a type. The other one still counts.
  func known<T>(_ read: () async throws -> [T]) async throws -> [T] {
    do { return try await read() } catch HKError.errorAuthorizationNotDetermined { return [] }
  }
  let today = HKQuery.predicateForSamples(withStart: day.start, end: day.end)
  let workouts = try await known {
    try await HKSampleQueryDescriptor(predicates: [.workout(today)], sortDescriptors: [])
      .result(for: store).map { workout in
        DayWorkout(
          span: DateInterval(start: workout.startDate, end: workout.endDate),
          kcal: activeCalories(of: workout), distance: hasDistance(workout))
      }
  }
  // Health adds up the samples itself, so a phone and a Watch aren't both counted.
  // Short steps share out a sample that crosses midnight or the end of a workout.
  // They start with a workout that began before midnight, to see what that day counted.
  let start = min(day.start, workouts.map(\.span.start).min() ?? day.start)
  let since = HKQuery.predicateForSamples(withStart: start, end: day.end)
  let energy = try await known {
    var steps = [(span: DateInterval, kcal: Double)]()
    try await HKStatisticsCollectionQueryDescriptor(
      predicate: .quantitySample(type: active, predicate: since), options: .cumulativeSum,
      anchorDate: day.start, intervalComponents: DateComponents(minute: 5)
    ).result(for: store).enumerateStatistics(from: start, to: day.end) { step, _ in
      if let sum = step.sumQuantity() {
        steps.append(
          (
            DateInterval(start: step.startDate, end: step.endDate),
            sum.doubleValue(for: .kilocalorie())
          ))
      }
    }
    return steps
  }
  return dayActivity(energy: energy, workouts: workouts, day: day)
}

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
    // iOS keeps the old zone in memory for an app that is open while it changes.
    Function("zone") { () -> String in
      NSTimeZone.resetSystemTimeZone()
      return TimeZone.current.identifier
    }
    Function("slotAlertsEnabled") { MealReminders.enabled }
    AsyncFunction("enableSlotAlerts") { (enabled: Bool) async throws -> Bool in
      try await MealReminders.enable(enabled)
    }
    AsyncFunction("syncSlotAlerts") { (json: String) async throws in
      if MealReminders.enabled { try await MealReminders.sync(json) }
    }

    AsyncFunction("authorize") {
      (export: Bool, nutrients: [String], workouts: Bool) async throws in
      guard HKHealthStore.isHealthDataAvailable() else { throw TodayError.unavailable }
      let write: Set<HKSampleType> =
        export
        ? Set<HKSampleType>(
          nutrients.compactMap { NutrientKey(rawValue: $0).flatMap { dietary[$0] } }
        ).union([energy]) : []
      try await self.store.requestAuthorization(toShare: write,
        read: export ? [] : workouts ? [active, .workoutType()] : [active])
      if export
        && !write.allSatisfy({ self.store.authorizationStatus(for: $0) == .sharingAuthorized })
      {
        throw TodayError.unavailable
      }
    }

    AsyncFunction("activity") { (zone: String) async throws -> [String: Double]? in
      try await readActivity(self.store, zone: zone)
    }

    // Starts, updates or, without a zone, stops the hourly updates.
    Function("countHourly") {
      (zone: String?, id: String, share: [String: Double], day: String?, sent: [String: Int]?)
        -> String in
      HourlyActivity.count(zone: zone, id: id, share: share, day: day, sent: sent)
    }

    Events("export")
    OnStartObserving("export") {
      Task { @MainActor [weak self] in
        BackgroundExport.listen { self?.sendEvent("export", ["run": $0]) }
      }
    }
    OnStopObserving("export") { Task { @MainActor in BackgroundExport.listen(nil) } }
    Function("exportWhileClosed") { (on: Bool) in BackgroundExport.on = on }
    AsyncFunction("exported") { (run: Int, ended: Bool) async in
      await BackgroundExport.finish(run, ended)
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
        // iOS can't ask in the background. The meal waits until Today is open.
        guard await UIApplication.shared.applicationState != .background else {
          throw TodayError.unavailable
        }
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
      // Signing in or out always sends an empty snapshot first.
      if json.isEmpty { defaults.removeObject(forKey: "widgetHeaders") }
      defaults.set(
        WidgetChoices.next(WidgetChoices.current.ids, signedIn: !json.isEmpty),
        forKey: WidgetChoices.storageKey)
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
    // Changes to goals come without a day.
    if !day.isEmpty { await BackgroundExport.start() }
  }
}
