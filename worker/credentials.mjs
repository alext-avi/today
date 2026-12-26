import { createHash, timingSafeEqual } from "node:crypto";
export function validOwnerKey(key) {
  return typeof key === "string" && key.length >= 32;
}
export function matchesTargets(ownerKey, value) {
  return (
    validOwnerKey(ownerKey) &&
    matches(
      createHash("sha256")
        .update("targets:" + ownerKey)
        .digest("hex"),
      value,
    )
  );
}
export function matchesWidget(ownerKey, value) {
  if (!validOwnerKey(ownerKey)) return false;
  const widgetKey = createHash("sha256")
    .update("widget:" + ownerKey)
    .digest("hex");
  return matches(widgetKey, value);
}
export function matches(key, value) {
  if (!validOwnerKey(key) || !value) return false;
  const digest = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(key), digest(value));
}
