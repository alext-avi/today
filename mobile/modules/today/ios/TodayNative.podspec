Pod::Spec.new do |s|
 s.name = 'TodayNative'
 s.version = '1.0.0'
 s.summary = 'HealthKit and WidgetKit for Today'
 s.description = s.summary
 s.author = 'Alex Thomas'
 s.homepage = 'https://github.com/alext-avi/today'
 s.source = { git: 'https://github.com/alext-avi/today.git' }
 s.license = 'MIT'
 s.platform = :ios, '15.1'
 s.static_framework = true
 s.pod_target_xcconfig = { 'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => '$(inherited) TODAY_NATIVE_POD' }
 s.dependency 'ExpoModulesCore'
 s.frameworks = 'BackgroundTasks', 'WidgetKit', 'HealthKit', 'WatchConnectivity'
 s.source_files = '**/*.swift'
 s.swift_version = '5.9'
end
