import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBrowserContext, fitsMessage, isBrowserContext, isHello, parseHostResponse } from "../dist/native-protocol.js";

const fixtures = new URL("../../contracts/native-messaging/fixtures/", import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, fixtures), "utf8"));
const { exchanges, production } = read("session.json");
const rejected = read("rejected.json");

test("generates the exact v1 snapshots and parses all matching fixture responses", () => {
  assert.ok(isHello(exchanges[0].request));
  for (const { request, response } of exchanges) {
    const payload = JSON.parse(JSON.stringify(request));
    assert.ok(fitsMessage(payload));
    if (request.type === "browser.context") {
      const { eventType, occurredAtUtc, sessionId, sequence, messageId, browserState, tabId, windowId, title, domain } = request;
      const state = browserState === "focused"
        ? { status: "active", tab: { tabId, windowId, title, domain, occurredAtUtc } }
        : browserState === "unfocused"
          ? { status: "inactive", reason: "browser-unfocused" }
          : { status: "unavailable", reason: "unsupported-url" };
      const snapshot = createBrowserContext({ type: eventType, state, occurredAtUtc }, sessionId, sequence, messageId);
      assert.deepEqual(snapshot, payload);
      assert.ok(isBrowserContext(payload));
    }
    assert.equal(response.replyTo, request.messageId);
    assert.deepEqual(parseHostResponse(JSON.parse(JSON.stringify(response))), response);
  }
  for (const response of Object.values(production)) {
    assert.ok(exchanges.some(({ request }) => response.replyTo === request.messageId));
    assert.deepEqual(parseHostResponse(response), response);
  }
});

test("rejects shared negative fixtures and parses their errors with exact fields", () => {
  for (const { name, request, response } of rejected) {
    assert.equal(isHello(request) || isBrowserContext(request), false, name);
    assert.deepEqual(parseHostResponse(response), response, name);
  }
});
