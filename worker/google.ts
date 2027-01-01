import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { Denied } from "./apple.ts";

export type GoogleEnv = {
  GOOGLE_SIGN_IN_ENABLED?: string;
  GOOGLE_CLIENT_ID?: string;
};

export const googleReady = (env: GoogleEnv) =>
  env.GOOGLE_SIGN_IN_ENABLED === "true" &&
  /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/.test(
    env.GOOGLE_CLIENT_ID ?? "",
  );

const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { cooldownDuration: 60000 },
);
const denied = () =>
  new Denied("Google could not confirm this sign-in. Try again.");

// The caller must supply a server-issued challenge and consume it exactly once
// before creating a session. No profile or email claim identifies a diary.
export async function verifiedGoogle(
  env: GoogleEnv,
  token: string,
  nonce: string,
) {
  if (!googleReady(env)) throw new Denied("Not found", 404);
  if (!nonce || !token || token.length > 12000) throw denied();
  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: env.GOOGLE_CLIENT_ID,
      maxTokenAge: "5m",
      requiredClaims: ["exp", "sub", "nonce"],
    });
    if (
      payload.nonce !== nonce ||
      payload.aud !== env.GOOGLE_CLIENT_ID ||
      typeof payload.sub !== "string" ||
      !payload.sub.trim() ||
      payload.sub.length > 255
    )
      throw denied();
    return {
      sub: payload.sub,
      email: payload.email_verified === true ? payload.email : undefined,
    };
  } catch (error) {
    if (error instanceof Denied) throw error;
    if (
      error instanceof errors.JOSEError &&
      !(error instanceof errors.JWKSTimeout) &&
      !(error instanceof errors.JWKSInvalid) &&
      error.code !== "ERR_JOSE_GENERIC"
    )
      throw denied();
    throw new Denied(
      "Google sign-in is unavailable. Try again.",
      503,
      "unavailable",
    );
  }
}
