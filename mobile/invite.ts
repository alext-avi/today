const letters = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
// What the invite code box shows after an edit turned `old` into `text`: capitals and
// digits in groups of four, as `npm run invite` prints them.
export function inviteCode(text: string, old = "") {
  const now = letters(text),
    before = letters(old);
  const grouped =
    now
      .slice(0, 16)
      .match(/.{1,4}/g)
      ?.join("-") ?? "";
  // Regrouping while someone fixes a letter in the middle would put the cursor in the
  // wrong place, so the dashes stay as they are until the box is left.
  const kept = text.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (old && now === before) return text.length < old.length ? kept : old;
  const atEnd = now.startsWith(before) || before.startsWith(now);
  if (atEnd || Math.abs(now.length - before.length) !== 1) return grouped;
  return now.length > 16 ? old : kept;
}
