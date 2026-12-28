// Signs test people in to a Worker on this computer, without Apple Accounts.
// It plays Apple's part, so the Worker runs its real sign-in, invite and session
// code. A Worker anywhere else trusts only Apple and ignores it: see worker/apple.ts.
import { createServer } from "node:http";
import { fakeApple } from "../test/apple.mjs";
const worker = "http://localhost:8787";
const { APPLE_PRIVATE_KEY, OPERATOR_KEY } = process.env;
if (!APPLE_PRIVATE_KEY || !OPERATOR_KEY) {
  console.error(
    "Run node scripts/local-vars.mjs first, then npm run test-login.",
  );
  process.exit(1);
}
export const people = { "test-one": "Test One", "test-two": "Test Two" };
const apple = await fakeApple(APPLE_PRIVATE_KEY.replaceAll("\\n", "\n"));
async function call(path, body, key) {
  const r = await fetch(worker + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key && { Authorization: "Bearer " + key }),
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw Error("Start the local Worker with npm run dev.");
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(Error(data.error), { code: data.code });
  return data;
}
async function session(person, zone = "America/New_York") {
  const input = () =>
    apple.native(person, {
      zone,
      firstName: people[person],
      lastName: "Person",
    });
  try {
    return await call("/v1/session", await input());
  } catch (e) {
    if (e.code !== "invite_required") throw e;
    // New here, so join the way anyone does.
    const { code } = await call("/operator/invites", { days: 1 }, OPERATOR_KEY);
    return call("/v1/session", { ...(await input()), invite: code });
  }
}
const server = createServer(async (req, res) => {
  const reply = async () => {
    const url = new URL(req.url, "http://127.0.0.1:8790");
    let body = "";
    for await (const chunk of req) body += chunk;
    if (url.pathname === "/test/session" && req.method === "POST") {
      // Not for web pages: a site you happen to visit can't use it.
      if (req.headers.origin || req.headers.host !== "127.0.0.1:8790")
        return Response.json({ error: "Not for browsers." }, { status: 403 });
      const { person, zone } = JSON.parse(body);
      if (!Object.hasOwn(people, person))
        return Response.json({ error: "Unknown person." }, { status: 400 });
      return Response.json(await session(person, zone));
    }
    if (url.pathname === "/auth/authorize") {
      const person = url.searchParams.get("person");
      if (Object.hasOwn(people, person ?? "")) {
        // Send codes only to the local Worker.
        const back = url.searchParams.get("redirect_uri");
        if (back !== worker + "/apple/callback")
          return new Response("Unknown return address", { status: 400 });
        return apple.handle(url.href, { sub: person });
      }
      const links = Object.entries(people).map(([id, name]) => {
        url.searchParams.set("person", id);
        return `<p><a href="${url.search.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">Continue as ${name}</a></p>`;
      });
      return new Response(
        `<!doctype html><title>Test sign-in</title><h1>Test sign-in</h1><p>This stands in for Apple on this computer.</p>${links.join("")}`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    return apple.handle(url.href, { body });
  };
  const response = await reply().catch((e) =>
    Response.json({ error: e.message }, { status: 503 }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
});
server.on("error", () => {
  console.error("Port 8790 is in use. Stop the other test sign-in first.");
  process.exit(1);
});
server.listen(8790, "127.0.0.1", () =>
  console.log(
    "Test sign-in is ready for the Worker at " +
      worker +
      ". If you just restarted it, wait a minute before signing in.",
  ),
);
