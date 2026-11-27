import assert from "node:assert/strict";
import test from "node:test";
const build = process.env.DAYTRACE_TEST_BUILD === "production" ? "dist-prod" : "dist";
const { nativeHostMode, nativeHostName } = await import(`../${build}/native-host-config.js`);

test("service worker wires Chrome activity through hello and current sync into the native port", async t => {
  const events = {};
  function listener(name) {
    return { addListener(callback) { events[name] = callback; } };
  }
  const tab = {
    id: 9, windowId: 4, active: true, incognito: false, status: "complete",
    title: "Synthetic tab", url: "https://example.com/path",
  };
  const window = { id: 4, type: "normal", state: "normal", focused: true, incognito: false };
  const messages = [];
  const checked = [];
  const chrome = {
    tabs: {
      query: async () => [tab], get: async () => tab,
      ...Object.fromEntries(["onActivated", "onUpdated", "onCreated", "onRemoved", "onAttached",
        "onDetached", "onReplaced"].map(name => [name, listener("tabs." + name)])),
    },
    windows: {
      getLastFocused: async () => window, get: async () => window, WINDOW_ID_NONE: -1,
      onFocusChanged: listener("windows.onFocusChanged"),
      onRemoved: listener("windows.onRemoved"), onCreated: listener("windows.onCreated"),
    },
    runtime: {
      onInstalled: listener("runtime.onInstalled"), onStartup: listener("runtime.onStartup"),
      onConnect: listener("runtime.onConnect"), onMessage: listener("runtime.onMessage"),
      getManifest: () => ({ version: "0.1.0" }),
      connectNative(name) {
        assert.equal(name, nativeHostName);
        return {
          onMessage: listener("port.onMessage"), onDisconnect: listener("port.onDisconnect"),
          postMessage: message => messages.push(message),
        };
      },
    },
    alarms: {
      async get() {}, async clear(name) { checked.push(name); }, onAlarm: listener("alarms.onAlarm"),
    },
    storage: { session: { async get() { return {}; } }, local: { async get() { return {}; } } },
  };
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  for (const method of ["info", "warn", "debug"]) t.mock.method(console, method, () => {});
  const flush = () => new Promise(setImmediate);
  await import(`../${build}/service-worker.js`);
  assert.equal(typeof events["tabs.onActivated"], "function");
  assert.equal(typeof events["alarms.onAlarm"], "function");
  await flush();
  if (nativeHostName === null) {
    assert.deepEqual(messages, []);
    assert.deepEqual(checked, ["daytrace-native-reconnect"]);
    return;
  }
  assert.equal(messages[0].type, "hello");
  function reply(type, fields) {
    events["port.onMessage"]({ protocolVersion: 1, type, replyTo: messages.at(-1).messageId, ...fields });
  }
  reply("hello_ack", { mode: nativeHostMode ?? "development", hostVersion: "0.1.0" });
  await flush();
  assert.equal(messages[1].eventType, "state_sync");
  assert.equal(messages[1].domain, "example.com");
  reply("ack", { status: "accepted" });
  events["windows.onFocusChanged"](-1);
  assert.equal(messages[2].eventType, "activity_stopped");
  assert.equal(messages[2].browserState, "unfocused");
  reply("ack", { status: "accepted" });
  assert.equal(messages.length, 3);
});
