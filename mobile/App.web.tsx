// The web build is only the local preview and browser tests. Metro picks this file
// there, so the welcome flow can be opened before the iPhone app launches it.
import React, { useEffect, useState } from "react";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  useFonts,
  Manrope_500Medium,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from "@expo-google-fonts/manrope";
import { api, type Profile, type Today } from "./diary";
import { ThemeProvider } from "./ui/Theme";
import { Welcome } from "./ui/Welcome";
import { unknown, type Connections } from "./welcome";

// "./App" would resolve back to this file.
const App: React.ComponentType = require("./App.tsx").default;
const [route, query] = window.location.hash.split("?");
const options = new URLSearchParams(query);

function WelcomePreview() {
  const [fonts] = useFonts({
    Manrope_500Medium,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const [today, setToday] = useState<Today>();
  const [open, setOpen] = useState(true);
  const [health, setHealth] = useState({ activity: false, exporting: false });
  useEffect(() => {
    if (!options.has("loading")) void api("demo").then(setToday);
  }, []);
  if (!fonts) return null;
  if (!open) return <Text>Welcome closed</Text>;
  return (
    <Welcome
      today={today ?? null}
      account={account}
      write={async (input) =>
        setToday(await api("demo", "welcome_goals", input))
      }
      close={() => setOpen(false)}
      health={{
        ...health,
        active: null,
        notice: options.get("notice") ?? undefined,
        change: async (on, exporting) => {
          if (options.has("deny")) throw Error("Health access is off.");
          setHealth({ ...health, [exporting ? "exporting" : "activity"]: on });
        },
      }}
      check={check}
    />
  );
}
const account = async (): Promise<Profile> => {
  if (options.has("deny")) throw Error("Offline");
  const profile = await api<Profile>("demo", "account");
  return { ...profile, firstName: options.get("name") };
};
const check = async (): Promise<Connections> => ({
  ...unknown,
  healthExport: options.has("deny") ? "denied" : null,
  watch: options.get("watch") as Connections["watch"],
  widgets: options.has("widgets") ? Number(options.get("widgets")) : null,
});
export default route === "#welcome"
  ? () => (
      <SafeAreaProvider>
        <ThemeProvider>
          <WelcomePreview />
        </ThemeProvider>
      </SafeAreaProvider>
    )
  : App;
