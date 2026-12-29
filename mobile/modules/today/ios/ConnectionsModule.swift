import ExpoModulesCore
import HealthKit
import UIKit
import WatchConnectivity
import WidgetKit

// Checks for the welcome flow. nil means the check itself failed.
public final class ConnectionsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TodayConnections")

    AsyncFunction("watch") { () async -> String? in
      guard WCSession.isSupported() else { return "none" }
      WatchLink.shared.publish()
      // Pairing is only known after the session activates, normally at launch.
      let session = WCSession.default
      for _ in 0..<20 where session.activationState != .activated {
        try? await Task.sleep(nanoseconds: 100_000_000)
      }
      guard session.activationState == .activated else { return nil }
      if !session.isPaired { return "none" }
      return session.isWatchAppInstalled ? "installed" : "paired"
    }

    AsyncFunction("widgets") { () async -> Int? in
      await withCheckedContinuation { done in
        WidgetCenter.shared.getCurrentConfigurations { result in
          done.resume(returning: try? result.get().filter { ["TodayWidget", "TodayGoals"].contains($0.kind) }.count)
        }
      }
    }

    AsyncFunction("copy") { (text: String) in
      UIPasteboard.general.string = text
    }.runOnQueue(.main)

    // HealthKit reports write access only. It never reveals whether reading was allowed.
    AsyncFunction("healthExport") { () async -> String? in
      guard HKHealthStore.isHealthDataAvailable() else { return nil }
      switch HKHealthStore().authorizationStatus(for: HKQuantityType(.dietaryEnergyConsumed)) {
      case .sharingAuthorized: return "allowed"
      case .sharingDenied: return "denied"
      case .notDetermined: return "undecided"
      @unknown default: return nil
      }
    }
  }
}
