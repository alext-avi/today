import React from "react";
import { Text, View } from "react-native";

// Only a development client can load the loopback diary. Keep Android
// releases closed until the authenticated client is available.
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
export default __DEV__ ? require("./App.tsx").default : Unavailable;
