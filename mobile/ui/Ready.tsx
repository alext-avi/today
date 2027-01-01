import React, { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Image,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "./Theme";
// The welcome art, drawn in assets/ready.svg, which is 390 points wide.
export function Ready({ short }: { short: boolean }) {
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  // A browser window can be much wider than a phone.
  const scale = Math.min(width / 390, 1.25);
  // The clock keeps the first 60 points. A short one leaves room for the form.
  const word = short ? Math.max(60, top + 4) : 120 * scale;
  const height = short ? word + 152 * scale : 337 * scale;
  const { green, amber, mint, paper } = useTheme();
  const [lit, setLit] = useState(true);
  useEffect(() => {
    let gone = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    void AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (still || gone) return;
      for (const [i, ms] of [500, 1000, 1500, 2000].entries())
        timers.push(setTimeout(() => setLit(i % 2 === 1), ms));
    });
    return () => {
      gone = true;
      timers.forEach(clearTimeout);
    };
  }, []);
  const box = {
    position: "absolute",
    top: word,
    width: 390 * scale,
    height: 112 * scale,
  } as const;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="nackly"
      style={{ height, overflow: "hidden", backgroundColor: green }}
    >
      <Image source={require("../assets/word.png")} style={box} />
      <Image
        source={require("../assets/lines.png")}
        tintColor={mint}
        style={box}
      />
      <View
        testID="cursor"
        style={{
          position: "absolute",
          left: 326.7 * scale,
          top: word + 23.6 * scale,
          width: 8 * scale,
          height: 70.7 * scale,
          borderRadius: 2.9 * scale,
          backgroundColor: amber,
          opacity: lit ? 1 : 0,
        }}
      />
      <Image
        source={require("../assets/wave.png")}
        tintColor={paper}
        resizeMode="stretch"
        // One point lower, so that no green line shows under it.
        style={{
          position: "absolute",
          bottom: -1,
          width: "100%",
          height: 32 * scale,
        }}
      />
    </View>
  );
}
