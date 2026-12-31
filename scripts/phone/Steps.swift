import XCTest

// Runs the steps from scripts/phone.sh on a real iPhone, in any app. One step a line.
final class Steps: XCTestCase {
  func testSteps() throws {
    continueAfterFailure = false
    var app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let device = XCUIDevice.shared
    let steps = ProcessInfo.processInfo.environment["STEPS"] ?? ""
    XCTAssertFalse(steps.allSatisfy(\.isWhitespace), "No steps arrived")
    var shots = Set<String>()
    for line in steps.split(separator: "\n") where !line.allSatisfy(\.isWhitespace) {
      let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
      let rest = parts.count > 1 ? parts[1] : ""
      // An empty name would match the first thing without a label.
      let complete = !rest.allSatisfy(\.isWhitespace) || ["home", "lock"].contains(parts[0])
      XCTAssert(complete, "Incomplete step: \(line)")
      // Label or identifier first, then any label that contains the text.
      func find() -> XCUIElement {
        let all = app.descendants(matching: .any)
        let exact = all.matching(NSPredicate(format: "label == %@ OR identifier == %@", rest, rest))
        if exact.firstMatch.waitForExistence(timeout: 10) {
          return exact.allElementsBoundByIndex.first { $0.isHittable } ?? exact.firstMatch
        }
        return all.matching(NSPredicate(format: "label CONTAINS[c] %@", rest)).firstMatch
      }
      // A covered element still has a place on the screen, and a tap there hits what covers it.
      func press(_ element: XCUIElement, _ action: (XCUIElement) -> Void) {
        guard element.waitForExistence(timeout: 10), element.isHittable else {
          return XCTFail("Can't be tapped: \(rest)")
        }
        action(element)
      }
      switch parts[0] {
      case "open":
        app = XCUIApplication(bundleIdentifier: rest)
        app.activate()
      // Another app's screen, such as com.apple.springboard for Siri's, without opening it.
      case "look": app = XCUIApplication(bundleIdentifier: rest)
      case "quit": XCUIApplication(bundleIdentifier: rest).terminate()
      case "home":
        device.press(.home)
        app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      case "lock": device.perform(NSSelectorFromString("pressLockButton"))
      case "tap": press(find()) { $0.tap() }
      // A switch shares its label with the text beside it.
      case "switch": press(app.switches[rest]) { $0.tap() }
      case "hold": press(find()) { $0.press(forDuration: 1.5) }
      case "see": XCTAssert(find().isHittable, "Not on the screen: \(rest)")
      case "gone":
        let left = app.descendants(matching: .any).matching(
          NSPredicate(format: "identifier == %@ OR label CONTAINS[c] %@", rest, rest)
        ).firstMatch
        XCTAssert(left.waitForNonExistence(timeout: 10), "Still on the screen: \(rest)")
      case "type": app.typeText(rest)
      case "swipe":
        switch rest {
        case "up": app.swipeUp()
        case "down": app.swipeDown()
        case "left": app.swipeLeft()
        case "right": app.swipeRight()
        default: XCTFail("Unknown step: \(line)")
        }
      case "siri": device.siriService.activate(voiceRecognitionText: rest)
      case "wait":
        Thread.sleep(forTimeInterval: try XCTUnwrap(Double(rest), "Unknown step: \(line)"))
      // Labels and their order, as VoiceOver gets them. With VoiceOver on, taps and swipes open things.
      case "tree": print("TREE \(rest)\n\(app.debugDescription)\nEND TREE")
      case "shot":
        XCTAssert(shots.insert(rest.lowercased()).inserted, "Two pictures named \(rest)")
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = rest
        picture.lifetime = .keepAlways
        add(picture)
      default: XCTFail("Unknown step: \(line)")
      }
    }
  }
}
