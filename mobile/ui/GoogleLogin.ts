// Metro resolves GoogleLogin.android.ts only on Android.
export const googleLogin:
  ((invite: string) => Promise<import("../diary").Session | null>) | null =
  null;
