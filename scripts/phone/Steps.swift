import XCTest

// Runs the steps from scripts/phone.sh on a real iPhone, in any app. One step a line.
// A line "case <name>" starts a test of its own, so one that fails doesn't stop the next.
// After "changes", the steps below a line "finally" run at the end, also when one before them failed.
// The lines it prints with @@ are for scripts/regression.mjs. The log is private: it holds what was on the screen.
final class Steps: XCTestCase {
  private var app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private static var shots = Set<String>()
  private var title = ""
  private var steps: [String] = []
  // Numbers and texts that `read` and `set` keep, for {name}, {name+120} and {name-5}.
  private var kept: [String: String] = [:]
  private var patience = 10.0
  private var last: [String] = []
  private var changed = false
  private var deadline = Date.distantFuture

  override class var defaultTestSuite: XCTestSuite {
    let suite = XCTestSuite(name: "Steps")
    let text = ProcessInfo.processInfo.environment["STEPS"] ?? ""
    var test = Steps(selector: #selector(testSteps))
    for line in text.components(separatedBy: "\n") where !line.allSatisfy(\.isWhitespace) {
      if line.hasPrefix("case ") {
        if !test.steps.isEmpty { suite.addTest(test) }
        let title = String(line.dropFirst(5))
        test = Steps(selector: named(title))
        test.title = title
      } else {
        test.steps.append(line)
      }
    }
    suite.addTest(test)
    return suite
  }

  // Xcode keeps the pictures of only one test of each name.
  private static func named(_ title: String) -> Selector {
    let shared = class_getInstanceMethod(Steps.self, #selector(testSteps))!
    let own = NSSelectorFromString(
      title.replacingOccurrences(of: "-", with: "_") + "AndReturnError:")
    class_addMethod(
      Steps.self, own, method_getImplementation(shared), method_getTypeEncoding(shared))
    return own
  }

  func testSteps() throws {
    continueAfterFailure = false
    XCTAssertFalse(steps.isEmpty, "No steps arrived")
    print("@@ case \(title)")
    let limit = Double(ProcessInfo.processInfo.environment["STEPS_LIMIT"] ?? "") ?? 3600
    let split = steps.firstIndex(of: "finally") ?? steps.count
    last = Array(steps.dropFirst(split + 1))
    deadline = Date().addingTimeInterval(limit)
    try run(Array(steps[..<split]))
    print("@@ passed")
  }

  override func tearDownWithError() throws {
    if testRun?.failureCount != 0 { try step("shot failed") }
    if changed {
      print("@@ cleanup")
      patience = 10
      deadline = .distantFuture
      // A step that fails ends it here.
      try run(last)
      print("@@ clean")
    }
  }

  // The steps from "while <name>" to "end" repeat for as long as that is on the page, or never run.
  private func run(_ lines: [String]) throws {
    var index = 0
    while index < lines.count {
      let line = lines[index]
      index += 1
      print("@@ step \(line)")
      if Date() > deadline { XCTFail("Out of time before: \(line)") }
      guard line.hasPrefix("while ") else {
        try step(line)
        continue
      }
      let end = try XCTUnwrap(lines[index...].firstIndex(of: "end"), "No end: \(line)")
      let name = try fill(String(line.dropFirst(6)), typed: false)
      var times = 0
      while matches(name).firstMatch.waitForExistence(timeout: 3) {
        times += 1
        XCTAssertLessThan(times, 20, "Doesn't end: \(line)")
        try run(Array(lines[index..<end]))
      }
      index = end + 1
    }
  }

  // Puts kept values into a step. With + or - the sum is written as the app shows it, 2,120,
  // or as a person types it, 2120.
  private func fill(_ text: String, typed: Bool) throws -> String {
    let pattern = try NSRegularExpression(pattern: #"\{(\w+)(?:([+-])(\d+))?\}"#)
    let source = text as NSString
    var result = text
    for match in pattern.matches(in: text, range: NSRange(location: 0, length: source.length))
      .reversed()
    {
      let name = source.substring(with: match.range(at: 1))
      var value = try XCTUnwrap(kept[name], "Nothing kept as \(name)")
      if match.range(at: 2).location != NSNotFound {
        let number = try XCTUnwrap(
          Double(value.replacingOccurrences(of: ",", with: "")), "\(name) isn't a number")
        let change = Double(source.substring(with: match.range(at: 3)))!
        let sum = source.substring(with: match.range(at: 2)) == "+" ? number + change : number - change
        let format = NumberFormatter()
        format.locale = Locale(identifier: "en_US")
        format.numberStyle = .decimal
        format.usesGroupingSeparator = !typed
        format.maximumFractionDigits = 1
        value = format.string(from: NSNumber(value: sum))!
      }
      result = (result as NSString).replacingCharacters(in: match.range, with: value)
    }
    return result
  }

  // The whole label or identifier. For a part of it, use *, as in: see Log Test soup*
  private func matches(_ name: String) -> XCUIElementQuery {
    named(app.descendants(matching: .any), name)
  }
  private func named(_ elements: XCUIElementQuery, _ name: String) -> XCUIElementQuery {
    elements.matching(NSPredicate(format: "label LIKE %@ OR identifier LIKE %@", name, name))
  }
  // A covered element still has a place on the screen, and a tap there hits what covers it.
  private func hittable(_ found: XCUIElementQuery) -> XCUIElement? {
    found.allElementsBoundByIndex.first { $0.exists && $0.isHittable }
  }
  // For see, need and time. "nackly x2" is two of them in view, not counting app icons, which
  // is how to tell widgets from the app. "Airplane Mode = off" is a switch.
  private func shows(_ name: String) -> Bool {
    let parts = name.components(separatedBy: " = ")
    let many = name.hasSuffix(" x1") ? 1 : name.hasSuffix(" x2") ? 2 : 0
    if parts.count == 1 && many == 0 { return find(matches(name)) != nil }
    let end = Date().addingTimeInterval(patience)
    repeat {
      if many > 0 {
        let found = matches(String(name.dropLast(3))).allElementsBoundByIndex
        // One widget can have the same label on several layers, in the same place.
        let places = found.filter { $0.exists && $0.elementType != .icon && $0.isHittable }
          .map { $0.frame }
        if many == 1 ? !places.isEmpty : places.contains(where: { !$0.intersects(places[0]) }) {
          return true
        }
      } else if let state = hittable(named(app.switches, parts[0]))?.value as? String,
        state == (parts[1] == "on" ? "1" : "0")
      {
        return true
      }
      Thread.sleep(forTimeInterval: 0.2)
    } while Date() < end
    return false
  }
  // Also waits for a page that is still sliding away.
  private func find(_ found: XCUIElementQuery, within: Double? = nil) -> XCUIElement? {
    let end = Date().addingTimeInterval(within ?? patience)
    repeat {
      if let element = hittable(found) { return element }
      Thread.sleep(forTimeInterval: 0.2)
    } while Date() < end
    return nil
  }

  private func step(_ line: String) throws {
    let device = XCUIDevice.shared
    let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
    let rest = try fill(parts.count > 1 ? parts[1] : "", typed: ["field", "set"].contains(parts[0]))
    // An empty name would match the first thing without a label.
    let complete = !rest.allSatisfy(\.isWhitespace) || ["home", "lock", "audit", "changes"].contains(parts[0])
    XCTAssert(complete, "Incomplete step: \(line)")
    // "name = value", for the steps that take two things.
    func pair() throws -> (String, String) {
      let range = try XCTUnwrap(rest.range(of: " = "), "Incomplete step: \(line)")
      return (String(rest[..<range.lowerBound]), String(rest[range.upperBound...]))
    }
    func press(_ name: String, _ action: (XCUIElement) -> Void) {
      guard let element = find(matches(name)) else { return XCTFail("Can't be tapped: \(line)") }
      action(element)
    }
    switch parts[0] {
    case "open":
      app = XCUIApplication(bundleIdentifier: rest)
      app.activate()
      // While it slides in, it loses taps.
      Thread.sleep(forTimeInterval: 1)
    // Starts the app again with a text size of its own, such as AccessibilityL. No setting changes.
    case "launch":
      let (id, size) = try pair()
      app = XCUIApplication(bundleIdentifier: id)
      app.launchArguments = [
        "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory" + size,
      ]
      app.launch()
    // Another app's screen, such as com.apple.springboard for Siri's, without opening it.
    case "look": app = XCUIApplication(bundleIdentifier: rest)
    case "quit": XCUIApplication(bundleIdentifier: rest).terminate()
    case "home":
      device.press(.home)
      app = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    case "lock": device.perform(NSSelectorFromString("pressLockButton"))
    case "tap": press(rest) { $0.tap() }
    // turn Airplane Mode = on does nothing if it's on already.
    case "turn":
      let (name, state) = try pair()
      // A switch shares its label with the text beside it.
      guard let element = find(named(app.switches, name)) else {
        return XCTFail("Can't be tapped: \(line)")
      }
      let wanted = state == "on" ? "1" : "0"
      if element.value as? String != wanted {
        // In Settings, a switch is as wide as its row.
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
      }
      let turned = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "value == %@", wanted), object: element)
      XCTAssertEqual(
        XCTWaiter.wait(for: [turned], timeout: patience), .completed, "Didn't turn: \(line)")
    case "hold": press(rest) { $0.press(forDuration: 1.5) }
    case "see": XCTAssert(shows(rest), "Not on the screen: \(line)")
    // time widget = pattern is a see that also reports how long it took.
    case "time":
      let (name, pattern) = try pair()
      let begun = Date()
      XCTAssert(shows(pattern), "Not on the screen: \(line)")
      print("@@ time \(Int(Date().timeIntervalSince(begun) * 1000)) \(name)")
    // A wrong name passes too, so first use see with the same text while it's there.
    case "gone":
      XCTAssert(
        matches(rest).firstMatch.waitForNonExistence(timeout: patience),
        "Still on the screen: \(line)")
    // What the phone may lack. Missing, it's skipped and not failed.
    case "need": if !shows(rest) { try skip(line) }
    // From here on, the case has changed something that its last steps must put back.
    // {appearance} is light or dark, as it was.
    case "changes":
      if kept["appearance"] == nil {
        keep("appearance", device.appearance == .dark ? "dark" : "light")
      }
      changed = true
      print("@@ changes")
    // How long see, gone, need and taps wait. Ten seconds unless this says otherwise.
    case "patience": patience = try XCTUnwrap(Double(rest), "Unknown step: \(line)")
    // read calories,goal = pattern keeps the first numbers in a label, or in a field.
    case "read":
      let (names, pattern) = try pair()
      let field = hittable(named(app.textFields, pattern))
      let element = try XCTUnwrap(field ?? find(matches(pattern)), "Not on the screen: \(line)")
      var text = (field == nil ? element.label : element.value as? String ?? "")[...]
      for name in names.split(separator: ",").map(String.init) {
        let number = text.range(of: #"\d[\d,]*(\.\d+)?"#, options: .regularExpression)
        let found = try XCTUnwrap(number, "No number: \(line)")
        keep(name, String(text[found]))
        text = text[found.upperBound...]
      }
    case "set":
      let (name, value) = try pair()
      keep(name, value)
    case "type": app.typeText(rest)
    // field Food = Test soup replaces what a field holds.
    case "field":
      let (name, text) = try pair()
      let field = scroll(named(app.textFields, name), line)
      // A device that has just started the app can lose letters.
      for _ in 0..<3 where field.value as? String != text {
        // At its end, so that deleting reaches everything.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        let old = (field.value as? String ?? "").count
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old) + text)
      }
      XCTAssert(field.value as? String == text, "Not typed: \(line)")
    // holds Food = Test soup looks at what is in a field.
    case "holds":
      let (name, text) = try pair()
      let field = scroll(named(app.textFields, name), line)
      XCTAssert(field.value as? String == text, "Not in the field: \(line)")
    case "scroll": scroll(matches(rest), line)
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
    // under Test soup = Edit taps the first Edit below that text, in a list where every row has one.
    case "under":
      let (name, button) = try pair()
      guard let row = find(matches(name)) else { return XCTFail("Not on the screen: \(line)") }
      let top = row.frame.maxY
      let below = matches(button).allElementsBoundByIndex.filter { $0.frame.minY >= top }
      guard let first = below.min(by: { $0.frame.minY < $1.frame.minY }), first.isHittable else {
        return XCTFail("Can't be tapped: \(line)")
      }
      first.tap()
    // appearance light
    case "appearance": device.appearance = rest == "dark" ? .dark : .light
    // Apple's check for controls that VoiceOver can't name or that are too small to touch.
    case "audit":
      if #available(iOS 17.0, *) {
        try app.performAccessibilityAudit(for: [.sufficientElementDescription, .hitRegion])
      } else {
        try skip(line)
      }
    // Labels and their order, as VoiceOver gets them. With VoiceOver on, taps and swipes open things.
    case "tree": print("TREE \(rest)\n\(app.debugDescription)\nEND TREE")
    case "shot":
      let name = title.isEmpty ? rest : title + "-" + rest
      XCTAssert(Self.shots.insert(name.lowercased()).inserted, "Two pictures named \(name)")
      let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      picture.name = name
      picture.lifetime = .keepAlways
      add(picture)
    default: XCTFail("Unknown step: \(line)")
    }
  }

  private func skip(_ line: String) throws -> Never {
    print("@@ skipped")
    throw XCTSkip("Not available: \(line)")
  }
  private func keep(_ name: String, _ value: String) {
    kept[name] = value
    print("@@ keep \(name) = \(value)")
  }

  // In short pulls, because a long one can carry the thing past the screen.
  @discardableResult
  private func scroll(_ found: XCUIElementQuery, _ line: String) -> XCUIElement {
    for pull in 0..<24 {
      if let element = find(found, within: 0.5) { return element }
      // Towards it, or down and then up for something that isn't on the page yet.
      let first = found.firstMatch
      let down = first.exists ? first.frame.midY > app.frame.midY : pull < 12
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.5 : 0.25))
      let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.25 : 0.5))
      from.press(forDuration: 0.05, thenDragTo: to)
    }
    XCTFail("Can't be scrolled to: \(line)")
    return found.firstMatch
  }
}
