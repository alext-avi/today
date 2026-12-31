import assert from "node:assert/strict";
import test from "node:test";
import { consentPage, stopPage } from "../worker/pages.ts";
const ask = {
  client: "Claude Code",
  redirectUri: "http://localhost:52814/callback",
  write: true,
  handle: "h",
};
const consent = (change) =>
  consentPage({ ...ask, ...change }, new Headers()).text();
// What a person reads: the page without its style, tags and entities.
const read = (html) =>
  html
    .replace(/<style>.*?<\/style>/s, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
test("the connect page names exactly the access it gives", async () => {
  const write = read(await consent()),
    readOnly = read(await consent({ write: false }));
  for (const text of [write, readOnly])
    assert.match(text, /Diary.*Meals.*Goals.*Slots.*Favorites.*Pantry/s);
  assert.match(write, /see and change all of these.*adding, editing and rem/);
  assert.doesNotMatch(write, /can’t change/);
  assert.match(readOnly, /can’t change anything/);
  assert.doesNotMatch(readOnly, /see and change|adding/);
});
test("the whole return address shows, with the host that will be opened in bold", async () => {
  for (const [uri, shown, host] of [
    [ask.redirectUri, ask.redirectUri, "localhost"],
    [
      "https://claude.ai@evil.example/claude.ai?a=1&b=<x>#f",
      "https://claude.ai@evil.example/claude.ai?a=1&b=%3Cx%3E#f",
      "evil.example",
    ],
    ["https://u:p@s.example:8443/", "https://u:p@s.example:8443/", "s.example"],
    // Look-alike letters show in the form the browser uses.
    ["https://clаude.ai/cb", "https://xn--clude-5ve.ai/cb", "xn--clude-5ve.ai"],
    ["cursor://cursor/callback", "cursor://cursor/callback", "cursor"],
    ["http://[::1]:80/a", "http://[::1]/a", "[::1]"],
    ["com.example.app:/callback", "com.example.app:/callback", null],
    [
      "https://a.example/" + "long/".repeat(200),
      "https://a.example/" + "long/".repeat(200),
      "a.example",
    ],
  ]) {
    const html = await consent({ redirectUri: uri });
    assert.ok(read(html).includes("Sends you back to" + shown), uri);
    const bold = html.match(/<strong>(.*?)<\/strong>/)?.[1] ?? null;
    assert.equal(bold, host, uri);
    if (host === "cursor") assert.match(html, /cursor:\/\/<strong>/);
    if (host === "evil.example") assert.match(html, /@<strong>evil/);
  }
});
test("a client's name can't add markup or push the address away", async () => {
  const client = `<img src=x onerror="a('b')">&` + "n".repeat(5000);
  for (const html of [
    await consent({ client }),
    await stopPage("cancelled", { client }).text(),
    await stopPage("failed", { detail: client }).text(),
  ]) {
    assert.doesNotMatch(html, /<img|onerror="/);
    assert.match(html, /&#60;img/);
  }
  assert.ok(
    (await consent({ client })).length < (await consent()).length + 500,
  );
  assert.match(await consent({ handle: '"><b>' }), /value="&#34;&#62;&#60;b/);
});
test("a stopped sign-in says why, what to do next and where it leads", async () => {
  for (const [why, status, words] of [
    ["early", 400, /One moment.*your chat app\. This page tries again/],
    ["unknown", 400, /doesn’t know this app.*remove Today there/],
    ["browser", 400, /Finish where you started.*Go back there/],
    ["expired", 400, /link has expired.*10 minutes/],
    ["account", 403, /Start on your iPhone first.*Create one/],
    ["hour", 429, /short break.*Wait an hour/],
    ["minute", 429, /short break.*Wait a minute/],
    ["cancelled", 200, /Nothing was connected.*any time/],
    ["failed", 400, /didn’t work.*Start again/],
  ]) {
    const response = stopPage(why);
    assert.equal(response.status, status);
    assert.match(
      response.headers.get("content-security-policy"),
      /^default-src 'none';/,
    );
    assert.equal(response.headers.get("refresh"), null);
    assert.match(read(await response.text()), words);
  }
  const href = '/authorize?a=1&b="';
  const next = stopPage("early", {
    next: { href, text: "Try now", after: 25 },
  });
  assert.equal(next.headers.get("refresh"), "25;url=" + href);
  assert.match(
    await next.text(),
    /href="\/authorize\?a=1&#38;b=&#34;">Try now/,
  );
});
