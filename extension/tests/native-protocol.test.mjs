import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_MESSAGE_BYTES, createBrowserContext, fitsMessage, isBrowserContext, isHello, parseHostResponse,
} from "../dist/native-protocol.js";

const occurredAtUtc = "2026-11-27T06:00:00.000Z";
const sessionId = crypto.randomUUID();
const messageId = crypto.randomUUID();

function snapshot(title, domain = "example.com") {
  return createBrowserContext({
    type: "state_sync", occurredAtUtc,
    state: { status: "active", tab: { title, domain, tabId: 1, windowId: 2, occurredAtUtc } },
  }, sessionId, 1, messageId);
}

test("allows canonical IPv4, IPv6 and IDN hostname fields with bounded Unicode titles", () => {
  for (const domain of ["localhost", "127.0.0.1", "[2001:db8::1]", "xn--e1afmkfd.xn--p1ai"]) {
    const context = snapshot("😀".repeat(513), domain);
    assert.ok(isBrowserContext(context));
    assert.equal(context.title, "😀".repeat(512));
    assert.equal(context.domain, domain);
  }
});

test("rejects host fields containing ports, paths, full URLs and malformed text", () => {
  const context = snapshot("Synthetic");
  for (const domain of ["example.com:443", "example.com/path", "https://example.com", "EXAMPLE.com", ""]) {
    assert.equal(isBrowserContext({ ...context, domain }), false);
    assert.equal(snapshot("Synthetic", domain).domain, null);
  }
  for (const title of ["Go to https://example.com/path", "https:example.com/path", "Go to ht\ttps://example.com"]) {
    assert.equal(snapshot(title).title, null);
    assert.equal(isBrowserContext({ ...context, title }), false);
  }
  assert.equal(snapshot("hello\ud800 world").title, "hello world");
});

test("validates exact shape, UTC instants, nullable fields and safe sequence values", () => {
  const context = snapshot("Synthetic");
  for (const invalid of [
    { url: "private" }, { browserState: "unfocused" }, { title: "𐀀".repeat(513) },
    { timestamp: occurredAtUtc }, { occurredAtUtc: "2026-02-30T06:00:00.000Z" },
    { occurredAtUtc: "2026-11-27T09:00:00.000+03:00" }, { eventType: "metadata_updated" },
    { sequence: 0 }, { sequence: Number.MAX_SAFE_INTEGER + 1 }, { tabId: "1" },
  ]) assert.equal(isBrowserContext({ ...context, ...invalid }), false);
  assert.equal(isBrowserContext([]), false);
  assert.equal(isBrowserContext(null), false);
});

test("validates hello and correlated host response envelopes by type", () => {
  const hello = { protocolVersion: 1, type: "hello", messageId, sessionId, extensionVersion: "0.1.0" };
  const ack = { protocolVersion: 1, type: "ack", replyTo: messageId, status: "accepted" };
  assert.ok(isHello(hello));
  assert.equal(isHello({ ...hello, extensionVersion: "0.1.0\n" }), false);
  assert.equal(isHello({ ...hello, sessionId: "invalid" }), false);
  assert.deepEqual(parseHostResponse(ack), ack);
  assert.equal(parseHostResponse({ ...ack, detail: "arbitrary" }), undefined);
  assert.equal(parseHostResponse({ ...ack, status: "duplicate" }), undefined);
  assert.equal(parseHostResponse({ ...ack, protocolVersion: false }), undefined);
  assert.equal(parseHostResponse({ ...ack, replyTo: "invalid" }), undefined);
});

test("applies the byte limit to outbound JSON", () => {
  assert.equal(fitsMessage({ title: "界".repeat(MAX_MESSAGE_BYTES / 2) }), false);
  assert.equal(fitsMessage(snapshot("Synthetic")), true);
});
