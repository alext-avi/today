module.exports = {
  type: "watch",
  name: "TodayWatch",
  displayName: "nackly",
  bundleIdentifier: ".watchkitapp",
  icon: "../../icon.png",
  deploymentTarget: "10.0",
  frameworks: ["SwiftUI", "WidgetKit"],
  entitlements: {
    "com.apple.security.application-groups": [
      "group.com.alexanderjthomas.today",
    ],
  },
};
