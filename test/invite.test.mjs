import assert from "node:assert/strict";
import test from "node:test";
import { inviteCode } from "../mobile/invite.ts";
const full = "ABCD-EFGH-JKMN-PQ29";
const type = (keys, box = "") =>
  [...keys].reduce((old, key) => inviteCode(old + key, old), box);
test("an invite code typed in small letters gets capitals and dashes", () => {
  assert.equal(type("abcd"), "ABCD");
  assert.equal(type("abcd-"), "ABCD");
  assert.equal(type("abcde"), "ABCD-E");
  assert.equal(type("abcddd"), "ABCD-DD");
  assert.equal(type("abcdefghjkmnpq29"), full);
  assert.equal(type("abcd-efgh jkmn.pq29"), full);
  assert.equal(type("é-_ !"), "");
  assert.equal(type("xyz", full), full);
});
test("a pasted invite code looks the same with or without dashes", () => {
  for (const pasted of [
    full,
    "abcdefghjkmnpq29",
    " abcd efgh\njkmn pq29 ",
    "abcdefghjkmnpq29x",
    "abcdefghjkmnpq299",
    full + "XYZ",
  ])
    for (const old of [
      "",
      "9",
      "A9",
      "ABCD-E",
      "ABCD-E9",
      full,
      "ABXD-EFGH-JKMN-PQ2",
      "ZZZZ-ZZZZ-ZZZZ-ZZZ",
      "ZZZZ-ZZZZ-ZZZZ-ZZZZ",
    ])
      assert.equal(inviteCode(pasted, old), full);
});
test("an invite code can be deleted from the end, past its dashes", () => {
  let box = full;
  for (let left = 15; left >= 0; left--) {
    box = inviteCode(box.slice(0, -1), box);
    assert.equal(box.replaceAll("-", ""), "ABCDEFGHJKMNPQ29".slice(0, left));
    assert.doesNotMatch(box, /-$/);
  }
});
test("fixing a letter in the middle leaves the dashes until the box is left", () => {
  assert.equal(inviteCode("ABD-EFGH", "ABCD-EFGH"), "ABD-EFGH");
  assert.equal(inviteCode("ABxD-EFGH", "ABD-EFGH"), "ABXD-EFGH");
  // Deleting the dash itself, and then the letter before it.
  assert.equal(inviteCode("ABCDEFGH", "ABCD-EFGH"), "ABCDEFGH");
  assert.equal(inviteCode("ABCEFGH", "ABCDEFGH"), "ABCEFGH");
  assert.equal(inviteCode("ABCEFGH"), "ABCE-FGH");
  // Several letters at once.
  assert.equal(inviteCode("ABC-EFGH-JK", "ABCD-XEFGH-JK"), "ABC-EFGH-JK");
  assert.equal(inviteCode("ABCD-E-JKMN", "ABCD-EFGH-JKMN"), "ABCD-E-JKMN");
  assert.equal(inviteCode("ABxy zCD-EF", "ABCD-EF"), "ABXYZCD-EF");
  // Nothing else gets in, and nothing at the end is pushed out.
  assert.equal(inviteCode("AB CD-EFGH", "ABCD-EFGH"), "ABCD-EFGH");
  assert.equal(inviteCode("ABD -EFGH", "ABD-EFGH"), "ABD-EFGH");
  assert.equal(inviteCode("AB-CD-EFGH", "ABCD-EFGH"), "ABCD-EFGH");
  assert.equal(inviteCode("ABXCD-EFGH-JKMN-PQ29", full), full);
  assert.equal(inviteCode("ABXYCD-EFGH-JKMN-PQ29", full), full);
});
test("letters typed faster than the box is redrawn are kept", () => {
  assert.equal(inviteCode("ABCDef", "ABCD-E"), "ABCD-EF");
  assert.equal(inviteCode("ABCDefg", "ABCD-E"), "ABCD-EFG");
});
