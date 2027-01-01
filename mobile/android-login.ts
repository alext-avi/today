// The Android release must have an HTTPS origin. Debug builds use the
// emulator-only demo and never pass a Google credential to that server.
export function androidLoginEnabled(server?: string, setting?: string) {
  if (!server || (setting !== undefined && setting !== "true")) return false;
  try {
    const url = new URL(server);
    return (
      url.protocol === "https:" && url.origin === server.replace(/\/$/, "")
    );
  } catch {
    return false;
  }
}
