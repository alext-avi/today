import assert from "node:assert/strict";
import test from "node:test";
import { light, night } from "../mobile/ui/palettes.ts";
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
    for (const part of [
      /Diary.*Meals.*Goals.*Slots.*Favorites.*Pantry/s,
      /10 minutes, in this browser\. Disconnect in Settings\./,
      /same Apple Account as in nackly.*Start in the nackly app first/,
    ])
      assert.match(text, part);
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
  assert.doesNotMatch(
    await consent({ redirectUri: "com.example.app:<img src=x>" }),
    /<img/,
  );
  assert.match(await consent({ handle: '"><b>' }), /value="&#34;&#62;&#60;b/);
});
test("a stopped sign-in says why, what to do next and where it leads", async () => {
  for (const [why, status, words] of [
    ["early", 400, /One moment.*your chat app\. This page tries again/],
    [
      "unknown",
      400,
      /doesn’t know this app.*remove nackly there.*still be called Today/,
    ],
    ["browser", 400, /Finish where you started.*Go back there/],
    ["expired", 400, /link has expired.*work once.*isn’t connected yet/],
    ["account", 403, /Start on your iPhone first.*Create one/],
    ["hour", 429, /short break.*Wait an hour/],
    ["minute", 429, /short break.*Wait a minute/],
    ["cancelled", 200, /Nothing was connected.*any time/],
    ["failed", 400, /didn’t work.*Start again/],
  ]) {
    const response = stopPage(why);
    assert.equal(response.status, status);
    assert.equal(
      response.headers.get("content-security-policy"),
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("refresh"), null);
    assert.match(read(await response.text()), words);
  }
  const href = '/authorize?a=1&b="';
  const next = stopPage("early", {
    next: { href, text: "Try now" },
    reload: { href, after: 35 },
  });
  assert.equal(next.headers.get("refresh"), "35;url=" + href);
  assert.match(
    await next.text(),
    /href="\/authorize\?a=1&#38;b=&#34;">Try now/,
  );
});
test("the pages use the app's Coast colors, whose contrast is tested there", async () => {
  const [day, dark] = (await consent()).split("prefers-color-scheme:dark");
  const rules = [
    [day, light.Coast, light.Coast.green],
    [dark, night.Coast, night.Coast.mint],
  ];
  for (const [css, { paper, ink, dim, soft }, accent] of rules)
    for (const [name, color] of Object.entries({
      bg: paper,
      ink,
      dim,
      soft,
      accent,
    }))
      assert.ok(
        css.includes(`--${name}:${color.replace("#000000", "#000")};`),
        name,
      );
});
