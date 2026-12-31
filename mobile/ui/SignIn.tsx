import React, { useState } from "react";
import { Text } from "react-native";
import * as Apple from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import * as Secure from "expo-secure-store";
import {
  api,
  demo,
  deviceZone,
  endpoint,
  preview,
  SignedOut,
  type Session,
} from "../diary";
import { inviteCode } from "../invite";
import { useTheme } from "./Theme";
import { Button, Field } from "./Controls";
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
export function SignIn({
  busy,
  enter,
}: {
  busy: boolean;
  enter: (session: Session) => Promise<void>;
}) {
  const { s, dark } = useTheme();
  const [invite, setInvite] = useState(""),
    [working, setWorking] = useState(false),
    [error, setError] = useState("");
  async function go(get: () => Promise<Session | null>) {
    if (working || busy) return;
    setWorking(true);
    setError("");
    try {
      const session = await get();
      if (session) await enter(session);
    } catch (e) {
      setError(
        e instanceof SignedOut || !(e instanceof Error)
          ? "Couldn’t sign in. Try again."
          : e instanceof TypeError
            ? "Connection lost. Try again when you’re back online."
            : e.message,
      );
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      {demo ? (
        <Button
          text="Open demo diary"
          disabled={working || busy}
          press={() =>
            void go(() => api<Session>("", "session", { demo: true }))
          }
        />
      ) : TestSignIn && endpoint === "http://localhost:8787" ? (
        <TestSignIn disabled={working || busy} go={(get) => void go(get)} />
      ) : (
        <>
          <Field
            label="Invite code · new accounts only"
            value={invite}
            set={(text) => setInvite((old) => inviteCode(text, old))}
            done={() => setInvite((old) => inviteCode(old))}
            capitals="characters"
          />
          {!preview && (
            <Apple.AppleAuthenticationButton
              buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
              buttonStyle={
                dark
                  ? Apple.AppleAuthenticationButtonStyle.WHITE
                  : Apple.AppleAuthenticationButtonStyle.BLACK
              }
              cornerRadius={16}
              style={{ height: 52, opacity: working || busy ? 0.5 : 1 }}
              onPress={() => void go(() => withApple(invite))}
            />
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.warn}>
          {error}
        </Text>
      )}
    </>
  );
}
