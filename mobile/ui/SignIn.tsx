import React, { useState } from "react";
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Apple from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import * as Secure from "expo-secure-store";
import {
  api,
  demo,
  deviceZone,
  endpoint,
  SignedOut,
  type Session,
} from "../diary";
import { inviteCode } from "../invite";
import { ResponseError } from "../outcomes";
import { useTheme } from "./Theme";
import { Button, Field, icon } from "./Controls";
// Written out in full because the bundler replaces the variable. In a build for any
// other server this is false, and the module is left out: scripts/check-release.mjs.
const TestSignIn =
  process.env.EXPO_PUBLIC_SERVER === "http://localhost:8787"
    ? (require("./TestSignIn") as typeof import("./TestSignIn")).TestSignIn
    : null;
const nameItem = "today-apple-name";
// Apple sends the name only the first time someone authorizes the app. Keep it
// until the account exists, so a mistyped invite code doesn't lose it.
async function rememberName(credential: Apple.AppleAuthenticationCredential) {
  const { givenName, familyName } = credential.fullName ?? {};
  if (givenName || familyName) {
    const name = { user: credential.user, givenName, familyName };
    await Secure.setItemAsync(nameItem, JSON.stringify(name));
    return name;
  }
  try {
    const kept = JSON.parse((await Secure.getItemAsync(nameItem)) ?? "null");
    return kept?.user === credential.user ? kept : null;
  } catch {
    return null;
  }
}
async function withApple(invite: string): Promise<Session | null> {
  const nonce = [...Crypto.getRandomBytes(32)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  let credential;
  try {
    credential = await Apple.signInAsync({
      requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME],
      nonce: await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        nonce,
      ),
    });
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_REQUEST_CANCELED") return null;
    throw Error("Apple sign-in didn’t finish. Try again.");
  }
  if (!credential.identityToken || !credential.authorizationCode)
    throw Error("Apple sign-in didn’t finish. Try again.");
  const name = await rememberName(credential);
  const session = await api<Session>("", "session", {
    identityToken: credential.identityToken,
    authorizationCode: credential.authorizationCode,
    nonce,
    invite: invite.trim() || undefined,
    firstName: name?.givenName?.slice(0, 80),
    lastName: name?.familyName?.slice(0, 80),
    zone: deviceZone(),
  });
  await Secure.deleteItemAsync(nameItem);
  return { ...session, apple: credential.user };
}
// The morning sky reaches behind the status bar. A lower one leaves room for a form.
function Morning({ low }: { low: boolean }) {
  const { dark } = useTheme();
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const full = (width * 92) / 220;
  return (
    <View
      style={{
        height: top + full * (low ? 0.55 : 1),
        overflow: "hidden",
        backgroundColor: dark ? "#0c3157" : "#bfe3f7",
      }}
    >
      <Image
        accessible={false}
        source={
          dark
            ? require("../assets/morning-dark.png")
            : require("../assets/morning-light.png")
        }
        style={{ position: "absolute", bottom: 0, width, height: full }}
      />
    </View>
  );
}
function Link({
  text,
  press,
  expanded,
}: {
  text: string;
  press: () => void;
  // Set for one that opens and closes what is below it.
  expanded?: boolean;
}) {
  const { s, dark, mint, green, dim } = useTheme();
  const color = expanded !== undefined ? dim : dark ? mint : green;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={press}
      style={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
      }}
    >
      <Text style={[s.bold, { color, textAlign: "center", flexShrink: 1 }]}>
        {text}
      </Text>
      {expanded !== undefined &&
        icon(expanded ? "chevron.up" : "chevron.down", dim, 13)}
    </Pressable>
  );
}
export function SignIn({
  busy,
  enter,
  retry,
  warning,
}: {
  busy: boolean;
  enter: (session: Session) => Promise<void>;
  // Set while this phone can't read its saved sign-in, which must not be replaced.
  retry?: () => void;
  warning: React.ReactNode;
}) {
  const { s, dark } = useTheme();
  const [joining, setJoining] = useState(false),
    [invite, setInvite] = useState(""),
    [details, setDetails] = useState(false),
    [working, setWorking] = useState(false),
    // `code` when the invite code is what's wrong.
    [error, setError] = useState<{ text: string; code?: boolean }>();
  const code = joining ? invite : "";
  function fail(e: unknown) {
    const reason = e instanceof ResponseError ? e.code : undefined;
    const next =
      reason === "invite_invalid"
        ? {
            text: "That code didn’t work. Check it, or ask for a new one.",
            code: true,
          }
        : reason === "invite_required"
          ? joining
            ? { text: "Enter your invite code, then try again.", code: true }
            : {
                text: "There’s no diary for this Apple Account yet. Use an invite to start one.",
              }
          : {
              text:
                e instanceof SignedOut || !(e instanceof Error)
                  ? "Couldn’t sign in. Try again."
                  : e instanceof TypeError
                    ? "Connection lost. Try again when you’re back online."
                    : e.message,
            };
    setError(next);
    AccessibilityInfo.announceForAccessibility(next.text);
  }
  async function go(get: () => Promise<Session | null>) {
    if (working || busy) return;
    setWorking(true);
    setError(undefined);
    try {
      const session = await get();
      if (session) await enter(session);
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }
  function show(join: boolean) {
    setJoining(join);
    setError(undefined);
  }
  function edit(text: string) {
    setInvite((old) => inviteCode(text, old));
    if (error?.code) setError(undefined);
  }
  const action = demo ? (
    <Button
      text="Open demo diary"
      disabled={working || busy}
      press={() =>
        void go(() =>
          api<Session>("", "session", {
            demo: true,
            invite: code || undefined,
          }),
        )
      }
    />
  ) : TestSignIn && endpoint === "http://localhost:8787" ? (
    <TestSignIn disabled={working || busy} go={(get) => void go(get)} />
  ) : (
    <Apple.AppleAuthenticationButton
      buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={
        dark
          ? Apple.AppleAuthenticationButtonStyle.WHITE
          : Apple.AppleAuthenticationButtonStyle.BLACK
      }
      cornerRadius={16}
      style={{ height: 52, opacity: working || busy ? 0.5 : 1 }}
      onPress={() => void go(() => withApple(code))}
    />
  );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Morning low={joining} />
      <View style={s.page}>
        <Text accessibilityRole="header" style={s.h}>
          {joining ? "Start your diary" : "Welcome back"}
        </Text>
        {joining ? (
          <Field
            label="Invite code"
            value={invite}
            set={edit}
            done={() => setInvite((old) => inviteCode(old))}
            capitals="characters"
            note={
              error?.code ? error.text : "Paste it or type it. It works once."
            }
            wrong={error?.code}
          />
        ) : (
          <Text style={s.body}>Your diary is right where you left it.</Text>
        )}
        {retry ? (
          <Button text="Try again" disabled={busy} press={retry} />
        ) : (
          action
        )}
        {error && !error.code && (
          <Text accessibilityRole="alert" style={s.warn}>
            {error.text}
          </Text>
        )}
        {warning}
        {!retry && (
          <Link
            text={
              joining ? "I already have a diary" : "New to Today? Use an invite"
            }
            press={() => show(!joining)}
          />
        )}
        {!joining && (
          <View>
            <Link
              text="Connection details"
              expanded={details}
              press={() => setDetails(!details)}
            />
            {details && (
              <Text style={[s.small, { textAlign: "center" }]}>
                {endpoint || "No server configured"}
              </Text>
            )}
          </View>
        )}
      </View>
    </ScrollView>
  );
}
