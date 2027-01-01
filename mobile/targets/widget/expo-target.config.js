module.exports = {
  type: "widget",
  name: "TodayWidget",
  displayName: "nackly",
  deploymentTarget: "17.0",
  frameworks: ["WidgetKit", "SwiftUI"],
  entitlements: {
    "aps-environment": "development",
    "com.apple.security.application-groups": [
      "group.com.alexanderjthomas.today",
    ],
  },
};
