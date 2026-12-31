// What the invite code box shows after an edit turned `old` into `text`: capitals and
// digits in groups of four, as `npm run invite` prints them.
export function inviteCode(text: string, old = "") {
  const kept = text.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (old && kept === old) return old;
  const letters = kept.replaceAll("-", "");
  const grouped =
    letters
      .slice(0, 16)
      .match(/.{1,4}/g)
      ?.join("-") ?? "";
  // How much of the old text is still there, before and after the edit.
  const shorter = Math.min(kept.length, old.length);
  let start = 0,
    end = 0;
  while (start < shorter && kept[start] === old[start]) start++;
  while (end < shorter - start && kept.at(-1 - end) === old.at(-1 - end)) end++;
  // Typed or deleted at the end, or something else was pasted over it.
  if (!end || (start + end) * 2 <= kept.length) return grouped;
  // An edit in the middle. iOS keeps the cursor's distance from the end, so regrouping
  // would put it at the wrong letter. The dashes wait until the person leaves the box.
  return letters.length > 16 ||
    (letters === old.replaceAll("-", "") && kept.length > old.length)
    ? old
    : kept;
}
