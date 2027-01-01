// The web pages of a sign-in: what a chat app asks for, and why a sign-in stopped.
// Client names and addresses come from strangers, so everything goes through escape().
const escape = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const clip = (name: unknown) => escape(String(name).slice(0, 80));
// Outlines from Tabler Icons (MIT).
const icons = {
  terminal:
    "M8 9l3 3l-3 3M13 15h3M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-14a2 2 0 0 1-2-2z",
  chat: "M8 9h8M8 13h6M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5l-5 3v-3h-2a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3z",
  Diary:
    "M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0M21 12c-2.4 4-5.4 6-9 6s-6.6-2-9-6c2.4-4 5.4-6 9-6s6.6 2 9 6",
  Meals: "M4 20h4l10.5-10.5a2.828 2.828 0 1 0-4-4l-10.5 10.5v4M13.5 6.5l4 4",
  Goals:
    "M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0",
  Slots: "M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0M12 7v5l3 3",
  Favorites:
    "M12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873l-6.158-3.245",
  Pantry:
    "M10 14a2 2 0 1 0 4 0a2 2 0 0 0-4 0M5 8h14a2 2 0 0 1 1.977 2.304l-1.255 7.152a3 3 0 0 1-2.966 2.544h-9.512a3 3 0 0 1-2.965-2.544l-1.255-7.152a2 2 0 0 1 1.977-2.304M17 10l-2-6M7 10l2-6",
  apple:
    "M8.286 7.008c-3.216 0-4.286 3.23-4.286 5.92c0 3.229 2.143 8.072 4.286 8.072c1.165-.05 1.799-.538 3.214-.538c1.406 0 1.607.538 3.214.538s4.286-3.229 4.286-5.381c-.03-.011-2.649-.434-2.679-3.23c-.02-2.335 2.589-3.179 2.679-3.228c-1.096-1.606-3.162-2.113-3.75-2.153c-1.535-.12-3.032 1.077-3.75 1.077c-.729 0-2.036-1.077-3.214-1.077M12 4a2 2 0 0 0 2-2a2 2 0 0 0-2 2",
  hourglass:
    "M6.5 7h11M6.5 17h11M6 20v-2a6 6 0 1 1 12 0v2a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1M6 4v2a6 6 0 1 0 12 0v-2a1 1 0 0 0-1-1h-10a1 1 0 0 0-1 1",
  window:
    "M4 8h16M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2zM8 4v4",
  phone:
    "M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2zM11 4h2M12 17v.01",
  hand: "M8 13v-7.5a1.5 1.5 0 0 1 3 0v6.5M11 5.5v-2a1.5 1.5 0 1 1 3 0v8.5M14 5.5a1.5 1.5 0 0 1 3 0v6.5M17 7.5a1.5 1.5 0 0 1 3 0v8.5a6 6 0 0 1-6 6h-2h.208a6 6 0 0 1-5.012-2.7l-.196-.3c-.312-.479-1.407-2.388-3.286-5.728a1.5 1.5 0 0 1 .536-2.022a1.867 1.867 0 0 1 2.28.28l1.47 1.47",
  check: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M9 12l2 2l4-4",
  alert: "M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0M12 8v4M12 16v.01",
};
const icon = (name: keyof typeof icons) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const nackly =
  '<svg class="nackly" viewBox="0 0 100 100" aria-hidden="true"><path d="M21 33Q21 28 26 28H27Q31.5 28 32.4 32.2C35.4 28.9 39.4 27 44 27C54.5 27 61 34 61 45V67Q61 73 55 73Q49 73 49 67V47C49 41.2 46 38 41.3 38C36.4 38 33 41.6 33 47V67Q33 73 27 73Q21 73 21 67Z"/><rect x="72" y="17" width="7" height="62" rx="2.5"/></svg>';
const style = `:root{color-scheme:light dark;--bg:#eef6fb;--card:#fff;--ink:#14354e;--dim:#4b6476;--line:#c5dae8;--soft:#dcecf7;--accent:#13567a;--apple:#000;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#0c141e;--ink:#eaf5ff;--dim:#abc2d8;--line:#354e66;--soft:#142a40;--accent:#59bdff;--apple:#fff;--on:#000}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:1.0625rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:26rem;margin:auto;padding:max(1.5rem,8vh) 20px 2rem}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .5rem}
h1,p{text-wrap:balance}
p{margin:0 0 1rem}
svg{width:1.25em;height:1.25em;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.apps{display:flex;align-items:center;justify-content:center;gap:.75rem;margin-bottom:1.25rem}
.apps span{display:grid;place-items:center;width:3.5rem;height:3.5rem;border:1px solid var(--line);border-radius:1rem;background:var(--card);font-size:1.5rem}
.apps i{width:2.5rem;border-top:2px dashed var(--accent)}
.apps .nackly{width:100%;height:100%;border-radius:.95rem;background:#13567a;fill:#fff;stroke:none}.nackly rect{fill:#ffd081}
.connect{text-align:center}
ul{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;list-style:none;margin:1rem 0;padding:0}
li{display:flex;align-items:center;gap:.4rem;background:var(--soft);border-radius:2rem;padding:.3rem .75rem;font-size:.9375rem}
li svg,.mark{color:var(--accent)}
.mark{display:grid;place-items:center;width:3.25rem;height:3.25rem;border-radius:50%;background:var(--soft);font-size:1.4rem;margin-bottom:1rem}
.dim{color:var(--dim);font-size:.9375rem}
.back{background:var(--soft);border-radius:.75rem;padding:.75rem;margin-bottom:1rem}
.back span{display:block;color:var(--dim);font-size:.9375rem}
button,.go{display:flex;align-items:center;justify-content:center;gap:.5rem;width:100%;min-height:3.25rem;padding:.75rem;margin-bottom:.5rem;border:0;border-radius:1rem;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;overflow-wrap:break-word;background:var(--apple);color:var(--on)}
button svg{fill:currentColor}
.quiet{background:none;color:var(--accent)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}`;
function page(title: string, body: string, headers: Headers, status: number) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  return new Response(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${style}</style><main>${body}</main></html>`,
    { headers, status },
  );
}
// The address as the browser will read it, so a misleading one can't hide its host.
function address(raw: string) {
  const { href, protocol, host, hostname } = new URL(raw);
  const user = href.slice(protocol.length).match(/^\/\/[^/?#]*@/)?.[0] ?? "";
  const start = href.indexOf(host, protocol.length + user.length);
  return (
    escape(href.slice(0, start)) +
    (hostname && `<strong>${escape(hostname)}</strong>`) +
    escape(href.slice(start + hostname.length))
  );
}
export function consentPage(
  ask: { client: string; redirectUri: string; write: boolean; handle: string },
  headers: Headers,
) {
  const client = clip(ask.client);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(
    new URL(ask.redirectUri).hostname,
  );
  const labels = [
    "Diary",
    "Meals",
    "Goals",
    "Slots",
    "Favorites",
    "Pantry",
  ] as const;
  return page(
    "Connect nackly",
    `<div class="connect"><div class="apps"><span>${icon(local ? "terminal" : "chat")}</span><i></i><span>${nackly}</span></div>
<h1><bdi>${client}</bdi> wants to use nackly</h1>
<ul>${labels.map((label) => `<li>${icon(label)}${label}</li>`).join("")}</ul>
<p>${ask.write ? "It can see and change all of these. That includes adding, editing and removing meals." : "It can see all of these. It can’t change anything."}</p>
<div class="back"><span>Sends you back to</span>${address(ask.redirectUri)}</div>
<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(ask.handle)}"><input type="hidden" name="client" value="${client}"><button name="decision" value="allow">${icon("apple")}Continue with Apple</button><button class="quiet" name="decision" value="deny">Cancel</button></form>
<p class="dim">10 minutes, in this browser. Disconnect in Settings.</p>
<p class="dim">Use the same Apple Account as in nackly on your iPhone. No diary yet? Start in the nackly app first.</p></div>`,
    headers,
    200,
  );
}
// Every way a sign-in can stop. `app` is the chat app's name, already escaped.
const stops = {
  early: [
    400,
    "hourglass",
    "One moment",
    (app: string) =>
      `nackly is still getting to know ${app}. This page tries again by itself.`,
  ],
  unknown: [
    400,
    "alert",
    "nackly doesn’t know this app",
    (app: string) =>
      `Start again from ${app}. If that doesn’t help, remove nackly there and add it again. It may still be called Today.`,
  ],
  browser: [
    400,
    "window",
    "Finish where you started",
    (app: string) =>
      `This sign-in began in another window or browser. Go back there, or start again from ${app}.`,
  ],
  // Also a finished sign-in that is opened again, so it can't say what was connected.
  expired: [
    400,
    "Slots",
    "This link has expired",
    (app: string) =>
      `Sign-ins last 10 minutes and work once. If ${app} isn’t connected yet, start again from there.`,
  ],
  account: [
    403,
    "phone",
    "Start on your iPhone first",
    () =>
      "There’s no diary for this Apple Account yet. Create one in the nackly app, then connect again.",
  ],
  hour: [
    429,
    "hand",
    "Take a short break",
    (app: string) =>
      `There were a lot of tries from here. Wait an hour, then start again from ${app}.`,
  ],
  minute: [
    429,
    "hand",
    "Take a short break",
    (app: string) =>
      `There were a lot of tries from here. Wait a minute, then start again from ${app}.`,
  ],
  cancelled: [
    200,
    "check",
    "Nothing was connected",
    (app: string) =>
      `You can close this page. Start again from ${app} any time.`,
  ],
  failed: [
    400,
    "alert",
    "Sign-in didn’t work",
    (app: string) => `Start again from ${app}.`,
  ],
} as const;
export function stopPage(
  why: keyof typeof stops,
  {
    client,
    detail = "",
    status,
    headers = new Headers(),
    next,
    reload,
  }: {
    client?: string;
    detail?: string;
    status?: number;
    headers?: Headers;
    next?: { href: string; text: string };
    // Where the page goes by itself, and after how many seconds.
    reload?: { href: string; after: number };
  } = {},
) {
  const [usual, mark, title, text] = stops[why];
  if (reload) headers.set("Refresh", `${reload.after};url=${reload.href}`);
  return page(
    title,
    `<div class="mark">${icon(mark)}</div><h1>${title}</h1><p>${detail && escape(detail) + " "}${text(client ? `<bdi>${clip(client)}</bdi>` : "your chat app")}</p>${next ? `<a class="go" href="${escape(next.href)}">${escape(next.text)}</a>` : ""}`,
    headers,
    status ?? usual,
  );
}
