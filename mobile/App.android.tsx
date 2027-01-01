import { androidLoginEnabled } from "./android-login";
import React from "react";
import { Text, View } from "react-native";

// Android sign-in is enabled by default for an HTTPS deployment.
function Unavailable() {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        backgroundColor: "#fff",
      }}
    >
      <Text style={{ color: "#12324b" }}>
        Android sign-in is not available yet.
      </Text>
    </View>
  );
}
export default __DEV__ ||
(process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN !== "false" &&
  androidLoginEnabled(
    process.env.EXPO_PUBLIC_SERVER,
    process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN,
  ))
  ? require("./App.tsx").default
  : Unavailable;
