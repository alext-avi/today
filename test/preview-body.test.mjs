import test from "node:test";
import assert from "node:assert/strict";
import { previewBody } from "../scripts/preview-body.mjs";
test("preview accepts split UTF-8 up to the exact byte limit", async () => {
  const text = '{"name":"café 🍐"}';
  const bytes = Buffer.from(text);
  const chunks = Array.from(bytes, (b) => Buffer.from([b]));
  assert.equal(await previewBody(chunks, bytes.length), text);
  assert.equal(await previewBody(chunks, bytes.length - 1), null);
});
