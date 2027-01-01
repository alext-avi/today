module.exports = {
  type: "watch-widget",
  name: "TodayComplications",
  displayName: "nackly",
  bundleIdentifier: ".watchkitapp.complications",
  deploymentTarget: "10.0",
  frameworks: ["SwiftUI", "WidgetKit"],
  entitlements: {
    "com.apple.security.application-groups": [
      "group.com.alexanderjthomas.today",
    ],
  },
};
