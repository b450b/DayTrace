import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { endianness, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decodeFrame, readFrames } from "../framing.mjs";

const origin = `chrome-extension://${"a".repeat(32)}/`;
const host = fileURLToPath(new URL("../host.mjs", import.meta.url));
const fixtureDirectory = new URL("../../../contracts/native-messaging/fixtures/", import.meta.url);
const { exchanges } = JSON.parse(readFileSync(new URL("session.json", fixtureDirectory), "utf8"));
const rejected = JSON.parse(readFileSync(new URL("rejected.json", fixtureDirectory), "utf8"));
const [hello, sync, , started, changed] = exchanges.map(({ request }) => request);

function frame(value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  const result = Buffer.alloc(4 + body.length);
  if (endianness() === "LE") result.writeUInt32LE(body.length);
  else result.writeUInt32BE(body.length);
  body.copy(result, 4);
  return result;
}

function manifest(t) {
  const directory = mkdtempSync(join(tmpdir(), "daytrace-host-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ allowed_origins: [origin] }));
  return path;
}

function runHost(t, input, caller = origin) {
  const result = spawnSync(process.execPath, [host, manifest(t), caller], {
    input, timeout: 3_000,
  });
  assert.ifError(result.error);
  return result;
}

async function replies(stdout) {
  return (await Array.fromAsync(readFrames(Readable.from([stdout])))).map(body => decodeFrame(body).value);
}

test("real process exchanges framed hello, sync, activity changes and latest state before EOF", async t => {
  const child = spawn(process.execPath, [host, manifest(t), origin], { timeout: 3_000 });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  const done = once(child, "close");
  const output = readFrames(child.stdout);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });

  for (const { request, response } of exchanges) {
    const bytes = frame(request);
    child.stdin.write(bytes.subarray(0, 2));
    child.stdin.write(bytes.subarray(2));
    const next = await output.next();
    assert.equal(next.done, false);
    const { value } = decodeFrame(next.value);
    assert.deepEqual(value, response);
    t.diagnostic(JSON.stringify(value));
  }

  child.stdin.end();
  assert.deepEqual(await output.next(), { done: true, value: undefined });
  assert.deepEqual(await done, [0, null]);
  assert.match(stderr, /Process started[\s\S]+Handshake accepted[\s\S]+Connection closed/);
  assert.doesNotMatch(stderr, /Тестовая|example\.com|漢字/);
});

test("returns the exact contract error for each rejected fixture", async t => {
  const result = runHost(t, Buffer.concat([frame(hello), ...rejected.map(({ request }) => frame(request))]));
  assert.equal(result.status, 0);
  assert.deepEqual((await replies(result.stdout)).slice(1), rejected.map(({ response }) => response));
});

test("bounded stream of 100 mixed valid and damaged frames stays synchronized and exits on EOF", async t => {
  const valid = Array.from({ length: 50 }, (_, index) => {
    const suffix = String(index + 1).padStart(12, "0");
    return { ...sync, messageId: `a0000000-0000-4000-8000-${suffix}`, sequence: index + 1 };
  });
  const malformed = frame(Buffer.from("{"));
  const result = runHost(t, Buffer.concat([frame(hello), ...valid.flatMap(message => [malformed, frame(message)])]));
  assert.equal(result.status, 0);
  const output = await replies(result.stdout);
  assert.equal(output.length, 101);
  for (const [index, message] of valid.entries()) {
    assert.equal(output[index * 2 + 1].code, "invalid_json");
    assert.equal(output[index * 2 + 2].replyTo, message.messageId);
    assert.equal(output[index * 2 + 2].status, "accepted");
  }
});

test("protocol rejects calls before handshake, repeated hello, wrong session, stale sequence and invalid states", async t => {
  const result = runHost(t, Buffer.concat([
    frame(sync), frame(hello), frame(hello), frame(started), frame(sync),
    frame({ ...changed, sessionId: crypto.randomUUID() }), frame(sync),
    frame({ ...changed, tabId: -1 }), frame({ ...changed, browserState: "unknown" }),
    frame({ ...changed, occurredAtUtc: "2026-02-30T06:00:00.000Z" }),
  ]));
  assert.equal(result.status, 0);
  const messages = await replies(result.stdout);
  assert.deepEqual(messages.map(message => message.code ?? message.type), [
    "unexpected_message", "hello_ack", "unexpected_message", "unexpected_message", "ack",
    "unexpected_message", "invalid_sequence", "invalid_message", "invalid_message", "invalid_message",
  ]);
  assert.equal(messages[0].replyTo, sync.messageId);
  assert.equal(messages[0].retryable, false);
});

test("protocol rejects unknown message types, incompatible versions and missing identifiers", async t => {
  const result = runHost(t, Buffer.concat([
    frame({ ...hello, protocolVersion: 9 }), frame({ ...hello, type: "unknown" }),
    frame({ ...hello, messageId: undefined }), frame({ ...hello, extensionVersion: { value: "0.1.0" } }),
  ]));
  assert.equal(result.status, 0);
  const messages = await replies(result.stdout);
  assert.deepEqual(messages.map(message => message.code), [
    "unsupported_version", "invalid_message", "invalid_message", "invalid_message",
  ]);
  assert.equal(messages[0].replyTo, hello.messageId);
  assert.equal(messages[2].replyTo, null);
});

test("invalid JSON/UTF-8, array, null and extra fields return errors without breaking the next frame", async t => {
  const result = runHost(t, Buffer.concat([
    frame(Buffer.from("{bad")), frame(Buffer.from([0xff])), frame([]), frame(null),
    frame({ ...hello, surprise: true }), frame(hello), frame({ ...sync, url: "https://example.com/private" }), frame(sync),
  ]));
  assert.equal(result.status, 0);
  assert.deepEqual((await replies(result.stdout)).map(message => message.code ?? message.type), [
    "invalid_json", "invalid_utf8", "invalid_message", "invalid_message", "invalid_message",
    "hello_ack", "invalid_message", "ack",
  ]);
});

test("rejects an origin outside allowed_origins before emitting stdout", t => {
  const result = runHost(t, frame(hello), `chrome-extension://${"b".repeat(32)}/`);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.length, 0);
  assert.match(result.stderr.toString(), /Extension origin rejected/);
});

test("EOF mid-frame or a corrupt size exits with empty stdout", t => {
  for (const bytes of [frame(hello).subarray(0, -1), Buffer.alloc(4)]) {
    const result = runHost(t, bytes);
    assert.equal(result.status, 1);
    assert.equal(result.stdout.length, 0);
    assert.match(result.stderr.toString(), /Truncated frame|Invalid frame size/);
  }
});

test("closed stdout reader terminates the host cleanly", async t => {
  const child = spawn(process.execPath, [host, manifest(t), origin], { timeout: 3_000 });
  const done = once(child, "close");
  child.stdout.destroy();
  child.stdin.end(frame(hello));
  assert.deepEqual(await done, [0, null]);
});
