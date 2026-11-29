import assert from "node:assert/strict";
import { endianness } from "node:os";
import { Readable } from "node:stream";
import test from "node:test";
import { MAX_MESSAGE_BYTES } from "../../../extension/dist/native-protocol.js";
import { decodeFrame, encodeFrame, readFrames } from "../framing.mjs";

const little = endianness() === "LE";
function header(length) {
  const bytes = Buffer.alloc(4);
  if (little) bytes.writeUInt32LE(length);
  else bytes.writeUInt32BE(length);
  return bytes;
}
const frames = async chunks => Array.fromAsync(readFrames(Readable.from(chunks)));

test("UTF-8 length and native byte order count Cyrillic, emoji and CJK in bytes", async () => {
  const message = { title: "English / Кириллица 😀 漢字" };
  const frame = encodeFrame(message);
  const bytes = Buffer.byteLength(JSON.stringify(message), "utf8");
  assert.ok(bytes > JSON.stringify(message).length);
  assert.deepEqual(frame.subarray(0, 4), header(bytes));
  assert.deepEqual(decodeFrame((await frames([frame]))[0]), { value: message });
});

test("framing decodes several frames with a split header and body", async () => {
  const first = encodeFrame({ value: "first" });
  const second = encodeFrame({ value: "second" });
  const all = Buffer.concat([first, second]);
  const chunks = Array.from(all, byte => Buffer.from([byte]));
  assert.deepEqual((await frames(chunks)).map(decodeFrame), [{ value: { value: "first" } }, { value: { value: "second" } }]);
  assert.equal((await frames([all])).length, 2);
});

test("clean EOF at a frame boundary", async () => {
  assert.deepEqual(await frames([]), []);
});

test("truncated header and truncated body fail at EOF", async () => {
  const frame = encodeFrame({ value: "first" });
  await assert.rejects(frames([frame.subarray(0, 3)]), /Truncated frame/);
  await assert.rejects(frames([frame.subarray(0, -1)]), /Truncated frame/);
});

test("zero length and oversized frames fail before allocation", async () => {
  await assert.rejects(frames([header(0)]), /Invalid frame size/);
  await assert.rejects(frames([header(MAX_MESSAGE_BYTES + 1)]), /Invalid frame size/);
  await assert.rejects(frames([header(0xffffffff)]), /Invalid frame size/);
  assert.throws(() => encodeFrame({ value: "x".repeat(MAX_MESSAGE_BYTES) }), /Invalid frame size/);
});

test("invalid JSON and invalid UTF-8 are distinguished", () => {
  assert.deepEqual(decodeFrame(Buffer.from("{invalid")), { error: "invalid_json" });
  assert.deepEqual(decodeFrame(Buffer.from([0xc3, 0x28])), { error: "invalid_utf8" });
});
