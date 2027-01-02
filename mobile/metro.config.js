const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname);
// Expo compiles these values into the code but leaves them out of its cache key.
// Without them, a build can get the number or the server of an earlier one.
config.cacheVersion = JSON.stringify(
  Object.entries(process.env)
    .filter(([name]) => name.startsWith("EXPO_PUBLIC_"))
    .sort(),
);
module.exports = config;
