import assert from "node:assert/strict";
import test from "node:test";
import { POPUP_CHANNEL, POPUP_PATH, parsePopupReply } from "../dist/popup-messages.js";
import { PREFERENCES_KEY } from "../dist/user-preferences.js";

const id = "synthetic-extension";
const url = `chrome-extension://${id}/${POPUP_PATH}`;
const sender = { id, url };
const flush = () => new Promise(setImmediate);
let generation = 0;

async function worker(t, initial = {}, options = {}) {
  const handlers = {};
  const listeners = name => ({ addListener(callback) { handlers[name] = callback; } });
  const stored = initial;
  const log = [];
  const ports = [];
  const windows = { id: 2, type: "normal", state: "normal", focused: true };
  const tab = { id: 7, windowId: 2, active: true, incognito: false, title: "Initial tab", url: "https://example.com/synthetic" };
  let reads = 0;
  let writeFailure = false;
  let lastError;
  const chrome = {
    tabs: {
      async query() { reads++; return [tab]; },
      async get() { reads++; return tab; },
      ...Object.fromEntries(["onActivated", "onUpdated", "onCreated", "onRemoved", "onAttached", "onDetached", "onReplaced"]
        .map(name => [name, listeners("tabs." + name)])),
    },
    windows: {
      getLastFocused: async () => windows, get: async () => windows, WINDOW_ID_NONE: -1,
      onFocusChanged: listeners("focus"), onCreated: listeners("window-created"), onRemoved: listeners("window-removed"),
    },
    runtime: {
      id, getURL: path => `chrome-extension://${id}/${path}`, getManifest: () => ({ version: "0.1.0" }),
      onConnect: listeners("connect"), onMessage: listeners("message"),
      onStartup: listeners("startup"), onInstalled: listeners("installed"),
      get lastError() { return lastError; },
      connectNative() {
        const index = ports.length;
        assert.equal(ports.filter(port => !port.closed).length, 0);
        const port = {
          onMessage: listeners("native-message-" + index),
          onDisconnect: listeners("native-disconnect-" + index),
          messages: [], closed: false,
          postMessage(message) { this.messages.push(message); },
          disconnect() { this.closed = true; },
          fail(message) {
            this.closed = true;
            lastError = { message };
            handlers["native-disconnect-" + index]();
            lastError = undefined;
          },
          answer(type, extra, protocolVersion = 1) {
            handlers["native-message-" + index]({
              protocolVersion, type, replyTo: this.messages.at(-1).messageId, ...extra,
            });
          },
          hello() { this.answer("hello_ack", { hostVersion: "0.1.0", mode: "development" }); },
          ack() { this.answer("ack", { status: "accepted" }); },
        };
        ports.push(port);
        return port;
      },
    },
    alarms: { async get() {}, async create() {}, async clear() { log.push("alarm-cleared"); }, onAlarm: listeners("alarm") },
    storage: {
      session: { async get() { return {}; }, async set() {} },
      local: {
        get() { return options.read ? options.read() : Promise.resolve({ ...stored }); },
        async set(values) {
          if (writeFailure) throw new Error("simulated storage error");
          Object.assign(stored, values);
        },
      },
    },
  };
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  for (const method of ["info", "warn", "debug"]) t.mock.method(console, method, () => {});
  await import(`../dist/service-worker.js?popup-test=${++generation}`);
  function request(command, source = sender) {
    return new Promise(resolve => {
      if (!handlers.message(command, source, resolve)) resolve(undefined);
    });
  }
  function subscribe(source = sender) {
    const updates = [];
    const port = { name: POPUP_CHANNEL, sender: source, onDisconnect: listeners("popup-disconnect"), postMessage: message => updates.push(message) };
    handlers.connect(port);
    return updates;
  }
  async function connected() {
    await flush();
    const port = ports.at(-1);
    port.hello();
    await flush();
    port.ack();
    return port;
  }
  return {
    handlers, tab, windows, request, subscribe, connected, stored, ports, log,
    get reads() { return reads; },
    failWrites(value) { writeFailure = value; },
  };
}

test("worker waits for saved pause before any browser read and creates a metadata-free Host session", async t => {
  let loaded;
  const w = await worker(t, {}, { read: () => new Promise(resolve => { loaded = resolve; }) });
  const updates = w.subscribe();
  assert.equal(updates[0].state.preferences, null);
  w.handlers.startup();
  w.handlers["tabs.onActivated"]();
  assert.equal(w.reads, 0);
  assert.equal(w.ports.length, 0);

  loaded({ [PREFERENCES_KEY]: { theme: "dark", trackingEnabled: false } });
  const port = await w.connected();
  assert.equal(w.reads, 0);
  assert.equal(port.messages[1].browserState, "unfocused");
  assert.equal(port.messages[1].title, null);
  const result = await w.request({ type: "get-state" });
  assert.ok(parsePopupReply(result));
  assert.equal(result.state.preferences.trackingEnabled, false);
  assert.equal(result.state.connection.state, "connected");
});

test("worker pauses tracked tab, ignores events while paused and resumes only with fresh metadata", async t => {
  const w = await worker(t);
  const port = await w.connected();
  const updates = w.subscribe();
  const initial = updates.at(-1).state;
  assert.equal(initial.activity.tab.title, "Initial tab");

  await Promise.all([w.request({ type: "set-tracking", enabled: false }), w.request({ type: "set-tracking", enabled: false })]);
  assert.equal(port.messages.at(-1).eventType, "activity_stopped");
  assert.equal(port.messages.at(-1).domain, null);
  port.ack();
  const count = port.messages.length;
  const reads = w.reads;
  w.handlers["tabs.onUpdated"](7, { title: "Do not read" }, w.tab);
  w.handlers["tabs.onActivated"]();
  w.handlers.focus(-1);
  await flush();
  assert.equal(w.reads, reads);
  assert.equal(port.messages.length, count);
  await w.request({ type: "set-theme", theme: "dark" });
  assert.deepEqual(w.stored[PREFERENCES_KEY], { theme: "dark", trackingEnabled: false });

  w.tab.title = "Fresh tab";
  w.tab.url = "https://fresh.example/path";
  w.handlers.focus(2);
  await w.request({ type: "set-tracking", enabled: true });
  await flush();
  assert.equal(port.messages.at(-1).eventType, "state_sync");
  assert.equal(port.messages.at(-1).title, "Fresh tab");
  port.ack();
  assert.equal(updates.at(-1).state.activity.tab.domain, "fresh.example");
  assert.ok(updates.every((value, index) => index === 0 || value.state.revision > updates[index - 1].state.revision));
});

test("popup commands and subscriptions are restricted to the extension popup sender", async t => {
  const w = await worker(t);
  await w.connected();
  for (const source of [{ ...sender, id: "other" }, { ...sender, url: "https://example.com" }, { ...sender, tab: { incognito: true } }]) {
    assert.equal(await w.request({ type: "set-tracking", enabled: false }, source), undefined);
    assert.deepEqual(w.subscribe(source), []);
  }
  assert.deepEqual(await w.request({ type: "set-theme", theme: "invalid" }), { type: "error", code: "invalid-command" });
  assert.equal((await w.request({ type: "get-state" })).state.preferences.trackingEnabled, true);
  const updates = w.subscribe();
  assert.equal(updates.length, 1);
  w.handlers["popup-disconnect"]();
  await w.request({ type: "set-theme", theme: "light" });
  assert.equal(updates.length, 1);
});

test("storage read error pauses tracking and failed resume keeps it paused", async t => {
  const w = await worker(t, {}, { read: async () => { throw new Error("temporary"); } });
  await w.connected();
  assert.equal(w.reads, 0);
  assert.equal((await w.request({ type: "get-state" })).state.preferencesError, "read-failed");
  w.failWrites(true);
  assert.deepEqual(await w.request({ type: "set-tracking", enabled: true }), { type: "error", code: "save-failed" });
  assert.equal(w.reads, 0);
  assert.equal((await w.request({ type: "get-state" })).state.preferences.trackingEnabled, false);
});

test("failed pause write preserves the live pause and allows retrying storage", async t => {
  const w = await worker(t);
  const port = await w.connected();
  w.failWrites(true);
  assert.deepEqual(await w.request({ type: "set-tracking", enabled: false }), { type: "error", code: "save-failed" });
  port.ack();
  const paused = (await w.request({ type: "get-state" })).state;
  assert.equal(paused.preferences.trackingEnabled, false);
  assert.equal(paused.preferencesError, "pause-not-saved");
  w.failWrites(false);
  const saved = (await w.request({ type: "set-tracking", enabled: false })).state;
  assert.equal(saved.preferencesError, null);
  assert.equal(w.stored[PREFERENCES_KEY].trackingEnabled, false);
});

test("reconnect clears the waiting alarm, stays paused and does not open duplicate Ports", async t => {
  const w = await worker(t);
  const first = await w.connected();
  first.fail("Specified native messaging host not found.");
  await w.request({ type: "set-tracking", enabled: false });
  let state = (await w.request({ type: "get-state" })).state;
  assert.equal(state.connection.error, "host-not-found");
  assert.equal(state.activity.reason, "tracking-paused");
  const reads = w.reads;
  const updates = w.subscribe();
  const replies = await Promise.all([w.request({ type: "reconnect" }), w.request({ type: "reconnect" })]);
  assert.ok(replies.every(reply => reply.state.connection.state === "handshaking"));
  assert.equal(w.ports.length, 2);
  assert.ok(w.log.includes("alarm-cleared"));
  assert.equal(w.reads, reads);
  const second = w.ports[1];
  second.hello();
  assert.equal(second.messages[1].browserState, "unfocused");
  second.ack();
  state = updates.at(-1).state;
  assert.equal(state.connection.state, "connected");
  assert.equal(state.preferences.trackingEnabled, false);
});

test("incompatible Host is reported and retried only on request; local tracking stays usable with Host missing", async t => {
  const w = await worker(t, { [PREFERENCES_KEY]: { theme: "system", trackingEnabled: false } });
  await flush();
  const first = w.ports[0];
  first.answer("hello_ack", { hostVersion: "0.1.0", mode: "development" }, 2);
  assert.equal((await w.request({ type: "get-state" })).state.connection.error, "incompatible-version");
  await w.request({ type: "reconnect" });
  w.ports[1].fail("Specified native messaging host not found.");
  w.tab.url = "chrome://settings/";
  await w.request({ type: "set-tracking", enabled: true });
  await flush();
  const state = (await w.request({ type: "get-state" })).state;
  assert.equal(state.preferences.trackingEnabled, true);
  assert.equal(state.activity.reason, "unsupported-url");
  assert.equal(state.connection.error, "host-not-found");
});
