import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createActivityTracker } from "../dist/activity-tracker.js";
import { createNativeTransport, RECONNECT_ALARM } from "../dist/native-messaging.js";
import { isBrowserContext, isMessageId } from "../dist/native-protocol.js";

const occurredAtUtc = "2026-11-27T06:00:00.000Z";
const active = (domain = "example.com", title = "Тестовая страница 😀 漢字") => ({
  status: "active", tab: { tabId: 42, windowId: 7, title, domain, occurredAtUtc },
});
const inactive = { status: "inactive", reason: "browser-unfocused" };
const unavailable = { status: "unavailable", reason: "unsupported-url" };
const event = (type = "state_sync", state = active()) => ({ type, state, occurredAtUtc });
const flush = () => new Promise(setImmediate);
const { production } = JSON.parse(readFileSync(
  new URL("../../contracts/native-messaging/fixtures/session.json", import.meta.url), "utf8",
));

function channel() {
  const listeners = [];
  return {
    listeners,
    addListener: listener => listeners.push(listener),
    emit: value => listeners.forEach(listener => listener(value)),
  };
}

function setup(t, requestSync, persisted = {}, hostMode = "development") {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  for (const method of ["info", "warn", "debug"]) t.mock.method(console, method, () => {});
  const ports = [];
  let alarm;
  let created = 0;
  let error;
  let failConnect = false;
  let lastErrorReads = 0;
  const runtime = {
    get lastError() {
      lastErrorReads++;
      return error;
    },
    getManifest: () => ({ version: "0.1.0" }),
    connectNative(name) {
      assert.equal(name, "com.example.test");
      assert.equal(ports.filter(port => !port.closed).length, 0);
      if (failConnect) throw new Error("test connect error");
      const port = {
        onMessage: channel(), onDisconnect: channel(), messages: [], closed: false,
        disconnect() { this.closed = true; },
        postMessage(message) { this.messages.push(message); },
        reply(type, overrides = {}) {
          const extra = type === "hello_ack" ? { hostVersion: "0.1.0", mode: hostMode } : { status: "accepted" };
          this.onMessage.emit({
            protocolVersion: 1, type, replyTo: this.messages.at(-1).messageId, ...extra, ...overrides,
          });
        },
        fail(message = "Native host has exited.") {
          this.closed = true;
          error = { message };
          this.onDisconnect.emit();
          error = undefined;
        },
        get last() { return this.messages.at(-1); },
      };
      ports.push(port);
      return port;
    },
  };
  const options = {
    hostName: "com.example.test",
    hostMode,
    requestSync: () => requestSync ? requestSync() : transport.publish(event()),
    runtime,
    alarms: {
      async get(name) { return alarm?.name === name ? alarm : undefined; },
      async create(name, { when }) { alarm = { name, scheduledTime: when }; created++; },
      async clear() { alarm = undefined; },
    },
    storage: {
      async get() { return { ...persisted }; },
      async set(change) { Object.assign(persisted, change); },
    },
  };
  const transport = createNativeTransport(options);
  async function retry(target = transport) {
    await flush();
    assert.ok(alarm);
    assert.equal(alarm.name, RECONNECT_ALARM);
    t.mock.timers.tick(Math.max(0, alarm.scheduledTime - Date.now()));
    alarm = undefined;
    target.onRetryAlarm(RECONNECT_ALARM);
    await flush();
    return ports.at(-1);
  }
  async function start() {
    await transport.start();
    return ports.at(-1);
  }
  async function ready() {
    const port = await start();
    port.reply("hello_ack");
    port.reply("ack");
    return port;
  }
  return {
    transport, options, start, ready, ports, retry,
    get alarm() { return alarm; },
    get created() { return created; },
    get lastErrorReads() { return lastErrorReads; },
    dropAlarm() { alarm = undefined; },
    failConnect() { failConnect = true; },
  };
}

test("connection: repeated start creates one port and registers each listener once", async t => {
  const { transport, ports } = setup(t);
  await Promise.all([transport.start(), transport.start(), transport.start()]);
  assert.equal(ports.length, 1);
  assert.equal(ports[0].onMessage.listeners.length, 1);
  assert.equal(ports[0].onDisconnect.listeners.length, 1);
});

test("connection: synchronous connect failure schedules recovery", async t => {
  const h = setup(t);
  h.failConnect();
  await h.start();
  await flush();
  assert.equal(h.ports.length, 0);
  assert.equal(h.alarm.scheduledTime - Date.now(), 30_000);
});

test("connection: stop cancels an active port; start creates a new one", async t => {
  const h = setup(t);
  const first = await h.ready();
  await h.transport.stop();
  assert.equal(first.closed, true);
  const next = await h.start();
  assert.notEqual(next, first);
  assert.equal(next.last.type, "hello");
  assert.equal(first.messages[0].sessionId, next.last.sessionId);
});

test("handshake: sends hello, drops pre-handshake activity and sends sync after matching hello_ack", async t => {
  const h = setup(t);
  const port = await h.start();
  assert.deepEqual(port.last, {
    protocolVersion: 1, type: "hello", messageId: port.last.messageId, sessionId: port.last.sessionId,
    extensionVersion: "0.1.0",
  });
  h.transport.publish(event("activity_started"));
  port.reply("hello_ack", { replyTo: crypto.randomUUID() });
  assert.equal(port.messages.length, 1);
  port.reply("hello_ack");
  assert.equal(port.last.eventType, "state_sync");
  assert.equal(port.last.continuity, "resync");
});

test("handshake: malformed reply, wrong type and timeout close the port", async t => {
  const h = setup(t);
  const port = await h.start();
  port.onMessage.emit(["bad"]);
  assert.equal(port.closed, true);
  const second = await h.retry();
  second.reply("ack");
  assert.equal(second.closed, true);
  const third = await h.retry();
  t.mock.timers.tick(4_999);
  assert.equal(third.closed, false);
  t.mock.timers.tick(1);
  assert.equal(third.closed, true);
});

test("events: wire format retains tracker type, original timestamp, UUIDs and ordered sequence", async t => {
  const h = setup(t);
  const port = await h.ready();
  for (const [type, state] of [
    ["activity_started", active()], ["activity_changed", active("example.org")],
    ["metadata_updated", active()], ["activity_stopped", inactive], ["state_unavailable", unavailable],
    ["state_sync", active()],
  ]) {
    h.transport.publish(event(type, state));
    assert.equal(port.last.eventType, type);
    assert.equal(port.last.occurredAtUtc, occurredAtUtc);
    assert.ok(isBrowserContext(port.last));
    assert.ok(isMessageId(port.last.messageId));
    assert.equal(port.last.sessionId, port.messages[0].sessionId);
    port.reply("ack");
  }
  assert.deepEqual(port.messages.slice(1).map(message => message.sequence), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(new Set(port.messages.map(message => message.messageId)).size, port.messages.length);
});

test("events: strips URL-shaped title and extra fields, suppresses incognito metadata", async t => {
  const h = setup(t);
  const port = await h.ready();
  const tab = active("example.com", "See https://example.com/page?private=synthetic");
  tab.tab.url = "https://example.com/secret";
  h.transport.publish(event("metadata_updated", tab));
  assert.equal(port.last.title, null);
  assert.equal(port.last.domain, "example.com");
  assert.doesNotMatch(JSON.stringify(port.last), /https?:\/\//);
  port.reply("ack");
  h.transport.publish(event("state_unavailable", { ...unavailable, reason: "incognito", tab: tab.tab }));
  for (const key of ["tabId", "windowId", "title", "domain"]) assert.equal(port.last[key], null);
  assert.equal(port.last.browserState, "unavailable");
  assert.doesNotMatch(JSON.stringify(port.last), /incognito|example\.com/);
});

test("ACK: only the expected message advances the queue; duplicate ACK is ignored", async t => {
  const h = setup(t);
  const port = await h.ready();
  h.transport.publish(event("activity_started"));
  const first = port.last;
  h.transport.publish(event("metadata_updated"));
  port.reply("ack", { replyTo: crypto.randomUUID() });
  assert.equal(port.last, first);
  port.reply("ack");
  const next = port.last;
  assert.equal(next.eventType, "metadata_updated");
  port.reply("ack", { replyTo: first.messageId });
  assert.equal(port.last, next);
  assert.equal(port.messages.length, 4);
});

test("ACK: timeout closes the port and discards queued events", async t => {
  const h = setup(t);
  const port = await h.ready();
  h.transport.publish(event("activity_started"));
  h.transport.publish(event("metadata_updated"));
  t.mock.timers.tick(5_000);
  assert.equal(port.closed, true);
  const next = await h.retry();
  next.reply("hello_ack");
  next.reply("ack");
  assert.deepEqual(next.messages.map(message => message.eventType ?? message.type), ["hello", "state_sync"]);
});

test("ACK: correlated retryable error reconnects; nonretryable error blocks", async t => {
  const h = setup(t);
  const port = await h.ready();
  h.transport.publish(event("activity_started"));
  port.onMessage.emit({ protocolVersion: 1, type: "error", replyTo: port.last.messageId,
    code: "desktop_unavailable", retryable: true });
  assert.equal(port.closed, true);
  const next = await h.retry();
  next.onMessage.emit({ protocolVersion: 1, type: "error", replyTo: next.last.messageId,
    code: "invalid_message", retryable: false });
  await flush();
  assert.equal(next.closed, true);
  assert.equal(h.alarm, undefined);
});

test("ACK: a full queue discards intermediates and requests a fresh resync after ACK", async t => {
  let snapshot = event();
  const h = setup(t, () => h.transport.publish(snapshot));
  const port = await h.ready();
  h.transport.publish(event("activity_started"));
  for (let i = 0; i < 1_000; i++) h.transport.publish(event("metadata_updated"));
  assert.equal(port.messages.length, 3);
  snapshot = event("state_sync", active("latest.example"));
  h.transport.publish(event("activity_changed", snapshot.state));
  h.transport.publish(event("metadata_updated", snapshot.state));
  port.reply("ack");
  assert.equal(port.last.eventType, "state_sync");
  assert.equal(port.last.domain, "latest.example");
  port.reply("ack");
  assert.equal(port.messages.length, 4);
});

for (const count of [2, 18]) {
  test(`focus loss replaces ${count} obsolete tab changes with a metadata-free sync`, async t => {
    const h = setup(t);
    const port = await h.ready();
    h.transport.publish(event("activity_started"));
    for (let i = 0; i < count; i++) h.transport.publish(event("activity_changed", active("previous.example")));
    h.transport.publish(event("activity_stopped", inactive));
    h.transport.publish(event("activity_started", active("returned.example")));
    assert.equal(port.messages.length, 3);

    port.reply("ack");
    assert.deepEqual([port.last.eventType, port.last.browserState, port.last.title, port.last.domain],
      ["state_sync", "unfocused", null, null]);
    port.reply("ack");
    assert.equal(port.last.eventType, "activity_started");
    assert.equal(port.last.domain, "returned.example");
    port.reply("ack");
    assert.equal(port.messages.length, 5);
  });
}

test("reconnect: one alarm, exponential backoff with cap and a finite retry budget", async t => {
  const h = setup(t);
  let port = await h.start();
  for (const delay of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
    port.fail();
    port.fail();
    await flush();
    assert.equal(h.alarm.scheduledTime - Date.now(), delay);
    port = await h.retry();
  }
  port.fail();
  await flush();
  assert.equal(h.alarm, undefined);
  assert.equal(h.created, 6);
  assert.equal(h.ports.length, 7);
  assert.equal(h.lastErrorReads, 13);
});

test("reconnect: missing host and failed launch retry slowly, forbidden origin pauses attempts", async t => {
  const h = setup(t);
  const first = await h.start();
  first.fail("Specified native messaging host not found.");
  await flush();
  assert.equal(h.alarm.scheduledTime - Date.now(), 120_000);
  const second = await h.retry();
  second.fail("Failed to start native messaging host.");
  await flush();
  assert.equal(h.alarm.scheduledTime - Date.now(), 240_000);
  const third = await h.retry();
  third.fail("Access to the specified native messaging host is forbidden.");
  await flush();
  assert.equal(h.alarm, undefined);
});

test("reconnect: wrong protocol version stays blocked after worker restart", async t => {
  const h = setup(t);
  const first = await h.start();
  first.reply("hello_ack", { protocolVersion: 2 });
  await flush();
  assert.equal(first.closed, true);
  assert.equal(h.alarm, undefined);
  const restarted = createNativeTransport(h.options);
  await restarted.start();
  restarted.onRetryAlarm(RECONNECT_ALARM);
  assert.equal(h.ports.length, 1);
});

test("reconnect: explicit unsupported-version reply blocks even with the current envelope version", async t => {
  const h = setup(t);
  const port = await h.start();
  port.onMessage.emit({ protocolVersion: 1, type: "error", replyTo: port.last.messageId,
    code: "unsupported_version", retryable: false });
  await flush();
  assert.equal(port.closed, true);
  assert.equal(h.alarm, undefined);
});

test("reconnect: stop cancels a planned alarm and ignores a late alarm", async t => {
  const h = setup(t);
  const first = await h.start();
  first.fail();
  await flush();
  assert.ok(h.alarm);
  await h.transport.stop();
  t.mock.timers.tick(30_000);
  h.transport.onRetryAlarm(RECONNECT_ALARM);
  assert.equal(h.ports.length, 1);
  assert.equal(h.alarm, undefined);
});

test("reconnect: worker restores missing alarm and starts a new observation session", async t => {
  const h = setup(t);
  const first = await h.start();
  first.fail();
  await flush();
  h.dropAlarm();
  const restarted = createNativeTransport(h.options);
  await restarted.start();
  assert.equal(h.ports.length, 1);
  const second = await h.retry(restarted);
  assert.notEqual(second.last.sessionId, first.last.sessionId);
});

test("reconnect: backoff grows after handshake without sync ACK and resets only after a working connection", async t => {
  const h = setup(t);
  const first = await h.start();
  first.fail();
  const second = await h.retry();
  second.reply("hello_ack");
  t.mock.timers.tick(5_000);
  await flush();
  assert.ok(second.closed);
  assert.equal(h.alarm.scheduledTime - Date.now(), 60_000);
  const third = await h.retry();
  third.reply("hello_ack");
  third.reply("ack");
  assert.ok(third.last.sequence > second.last.sequence);
  third.fail();
  await flush();
  assert.equal(h.alarm.scheduledTime - Date.now(), 30_000);
  assert.match(console.info.mock.calls.at(-1).arguments[0], /\(1\/6\)/);
});

for (const [state, wireState] of [[active(), "focused"], [inactive, "unfocused"], [unavailable, "unavailable"]]) {
  test(`sync: sends the fresh ${wireState} state after hello_ack`, async t => {
    const h = setup(t, () => h.transport.publish(event("state_sync", state)));
    const port = await h.start();
    port.reply("hello_ack");
    assert.equal(port.last.browserState, wireState);
    assert.equal(port.last.eventType, "state_sync");
  });
}

test("sync: changes while offline and during handshake are represented by the current sync only", async t => {
  let current = event();
  const h = setup(t, () => h.transport.publish(current));
  const first = await h.ready();
  first.fail();
  current = event("state_sync", active("offline.example"));
  h.transport.publish(event("activity_changed", current.state));
  const next = await h.retry();
  current = event("state_sync", active("current.example"));
  h.transport.publish(event("activity_changed", current.state));
  next.reply("hello_ack");
  assert.equal(next.last.domain, "current.example");
  assert.equal(next.last.sequence, 2);
  next.reply("ack");
  assert.equal(next.messages.length, 2);
});

test("sync: tracker revision rejects an old read; changes during sync ACK follow the sync", async t => {
  const reads = [];
  const h = setup(t, () => tracker.sync());
  const tracker = createActivityTracker(() => new Promise(resolve => reads.push(resolve)), h.transport.publish);
  const port = await h.start();
  port.reply("hello_ack");
  tracker.refresh();
  reads[1]({ status: "available", tab: active("fresh.example").tab });
  await flush();
  assert.equal(port.last.eventType, "state_sync");
  assert.equal(port.last.domain, "fresh.example");
  reads[0]({ status: "available", tab: active("stale.example").tab });
  await flush();
  tracker.refresh();
  reads[2]({ status: "available", tab: active("newer.example").tab });
  await flush();
  assert.equal(port.messages.length, 2);
  port.reply("ack");
  assert.equal(port.last.domain, "newer.example");
  assert.equal(port.last.eventType, "activity_changed");
});

test("sync: lack of a fresh tracker publication times out without sending activity", async t => {
  const h = setup(t, () => {});
  const port = await h.start();
  port.reply("hello_ack");
  h.transport.publish(event("activity_started"));
  t.mock.timers.tick(5_000);
  assert.equal(port.closed, true);
  assert.equal(port.messages.length, 1);
});

test("race: stale disconnect, hello_ack, ACK and alarm leave the new port alone", async t => {
  const h = setup(t);
  const first = await h.ready();
  h.transport.publish(event("activity_started"));
  first.fail();
  const second = await h.retry();
  first.reply("hello_ack", { replyTo: second.last.messageId });
  first.fail();
  assert.equal(second.messages.length, 1);
  second.reply("hello_ack");
  h.transport.publish(event("metadata_updated"));
  first.reply("ack", { replyTo: second.last.messageId });
  assert.equal(second.messages.length, 2);
  second.reply("ack");
  h.transport.onRetryAlarm(RECONNECT_ALARM);
  t.mock.timers.tick(4_999);
  second.reply("ack");
  t.mock.timers.tick(1);
  assert.equal(h.ports.length, 2);
  assert.equal(second.closed, false);
});

test("race: simultaneous postMessage exception and disconnect schedule one retry", async t => {
  const h = setup(t);
  const port = await h.ready();
  port.postMessage = () => {
    port.fail();
    throw new Error("already disconnected");
  };
  h.transport.publish(event("activity_started"));
  await flush();
  assert.equal(h.created, 1);
});

test("race: stop supersedes a pending start before async initialization completes", async t => {
  const h = setup(t);
  await Promise.all([h.transport.start(), h.transport.stop()]);
  assert.equal(h.ports.length, 0);
  await h.transport.start();
  assert.equal(h.ports.length, 1);
});

test("production rejects a development hello before any browser data leaves the worker", async t => {
  const h = setup(t, undefined, {}, "production");
  const port = await h.start();
  port.reply("hello_ack", { mode: "development" });
  await flush();
  assert.equal(port.closed, true);
  assert.deepEqual(port.messages.map(message => message.type), ["hello"]);
  assert.equal(h.alarm, undefined);
  assert.match(console.warn.mock.calls[0].arguments[0], /Unexpected native host mode/);
});

test("production reconnects promptly after a connected Desktop closes", async t => {
  const h = setup(t, undefined, {}, "production");
  const first = await h.ready();
  first.fail();
  t.mock.timers.tick(1000);
  const restarted = h.ports.at(-1);
  assert.notEqual(restarted, first);
  t.mock.timers.tick(60_000);
  assert.equal(h.ports.length, 2);
  assert.equal(h.transport.getSnapshot().state, "handshaking");
  restarted.reply("hello_ack");
  assert.equal(restarted.last.eventType, "state_sync");
  restarted.reply("ack");
  assert.equal(h.transport.getSnapshot().state, "connected");
});

test("production waits on the original port when Chrome opens before Desktop", async t => {
  const h = setup(t, undefined, {}, "production");
  const port = await h.start();
  t.mock.timers.tick(60_000);
  assert.equal(port.closed, false);
  assert.equal(port.messages.length, 1);
  port.reply("hello_ack");
  port.reply("ack");
  assert.equal(h.transport.getSnapshot().state, "connected");
});

test("production keeps retrying while Desktop stays closed, then recovers", async t => {
  const h = setup(t, undefined, {}, "production");
  let port = await h.start();
  for (let attempt = 0; attempt < 9; attempt++) {
    port.onMessage.emit({ ...production.unavailableAtHello, replyTo: port.last.messageId });
    assert.equal(h.transport.getSnapshot().state, "waiting");
    const retry = await h.retry();
    assert.notEqual(retry, port);
    port = retry;
  }
  port.reply("hello_ack");
  port.reply("ack");
  assert.equal(h.transport.getSnapshot().state, "connected");
});

test("production retries an unavailable Desktop at handshake or sync and then sends the latest state", async t => {
  let current = event();
  const h = setup(t, () => h.transport.publish(current), {}, "production");
  const first = await h.start();
  const reply = (port, response) => port.onMessage.emit({ ...response, replyTo: port.last.messageId });
  reply(first, production.unavailableAtHello);
  assert.equal(first.closed, true);
  assert.equal(first.messages.length, 1);
  assert.match(console.warn.mock.calls[0].arguments[0], /desktop_unavailable/);

  const second = await h.retry();
  reply(second, production.helloAck);
  assert.equal(second.last.eventType, "state_sync");
  reply(second, production.unavailableAtSync);
  assert.equal(second.closed, true);
  assert.equal(console.info.mock.calls.some(call => call.arguments[0] === "[DayTrace] State synchronized"), false);

  current = event("state_sync", active("new.example"));
  h.transport.publish(event("activity_changed", current.state));
  const third = await h.retry();
  reply(third, production.helloAck);
  assert.equal(third.last.eventType, "state_sync");
  assert.equal(third.last.domain, "new.example");
  assert.equal(third.last.sequence, second.last.sequence + 1);
  third.reply("ack");
  assert.equal(third.messages.length, 2);
  assert.equal(console.info.mock.calls.at(-1).arguments[0], "[DayTrace] State synchronized");

  h.transport.publish(event("metadata_updated", current.state));
  reply(third, production.unavailableAtSync);
  assert.equal(third.closed, true);
  const restored = await h.retry();
  reply(restored, production.helloAck);
  restored.reply("ack");
  assert.equal(console.info.mock.calls.at(-1).arguments[0], "[DayTrace] Connection restored");
});

test("privacy pause replaces unsent activity while an older message awaits ACK", async t => {
  const h = setup(t);
  const port = await h.ready();
  h.transport.publish(event("activity_started", active("sent.example")));
  h.transport.publish(event("activity_changed", active("queued.example")));
  h.transport.publish(event("activity_stopped", { status: "inactive", reason: "tracking-paused" }));
  port.reply("ack");
  assert.equal(port.last.eventType, "activity_stopped");
  assert.equal(port.last.domain, null);
  port.reply("ack");
  assert.equal(port.messages.some(message => message.domain === "queued.example"), false);
});

test("privacy pause during an outstanding synchronization read sends an immediate inactive sync", async t => {
  const h = setup(t, () => {});
  const port = await h.start();
  port.reply("hello_ack");
  h.transport.publish(event("activity_stopped", { status: "inactive", reason: "tracking-paused" }));
  assert.equal(port.last.eventType, "state_sync");
  assert.equal(port.last.domain, null);
  port.reply("ack");
  assert.equal(h.transport.getSnapshot().state, "connected");
});
