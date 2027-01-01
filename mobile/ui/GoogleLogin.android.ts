import { requireOptionalNativeModule } from "expo-modules-core";
import { api, deviceZone, type Session } from "../diary";

const google = requireOptionalNativeModule<{
  signIn(clientId: string, nonce: string): Promise<string | null>;
}>("NacklyGoogle");

export async function googleLogin(invite: string): Promise<Session | null> {
  if (!google) throw Error("Google sign-in requires the Android app.");
  const { clientId, nonce } = await api<{ clientId: string; nonce: string }>(
    "",
    "google/challenge",
    {},
  );
  const identityToken = await google.signIn(clientId, nonce).catch(() => {
    throw Error(
      "Google sign-in didn’t finish. Check your Google account and try again.",
    );
  });
  if (!identityToken) return null;
  const { token, created } = await api<{ token: string; created: boolean }>(
    "",
    "google/session",
    {
      identityToken,
      nonce,
      zone: deviceZone(),
      invite: invite.trim() || undefined,
    },
  );
  if (!token?.startsWith("today_session_"))
    throw Error("Sign-in failed. Try again.");
  // The Android app has no Siri or Apple widget integrations.
  return { token, created, widget: "", log: "", targets: "", favorite: "" };
}
