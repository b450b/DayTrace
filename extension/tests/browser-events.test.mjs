import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createActivityTracker } from "../dist/activity-tracker.js";
import { registerBrowserEvents } from "../dist/browser-events.js";

const time = "2026-11-27T09:30:00.000Z";
const active = (id = 1, windowId = 4, title = "Example") => ({
  status: "available",
  tab: { tabId: id, windowId, title, domain: "example.test", occurredAtUtc: time },
});
const unavailable = reason => ({ status: "unavailable", reason });
const liveTab = { id: 1, windowId: 4, active: true, incognito: false };

function event() {
  let listener;
  return {
    addListener(callback) {
      assert.equal(listener, undefined);
      listener = callback;
    },
    emit(...args) {
      assert.equal(typeof listener, "function");
      listener(...args);
    },
  };
}

async function setup(initial = active()) {
  const tabs = Object.fromEntries(
    ["Activated", "Updated", "Created", "Removed", "Attached", "Detached", "Replaced"]
      .map(name => [`on${name}`, event()]),
  );
  const windows = { WINDOW_ID_NONE: -1, onFocusChanged: event(), onCreated: event(), onRemoved: event() };
  const events = [];
  let result = initial;
  let reads = 0;
  const tracker = createActivityTracker(async () => { reads++; return result; }, change => events.push(change), () => time);
  registerBrowserEvents(tracker, { tabs, windows });
  tracker.sync();
  await setImmediate();
  return {
    tabs, windows, events,
    get reads() { return reads; },
    async send(signal, next, ...args) {
      result = next;
      signal.emit(...args);
      await setImmediate();
    },
  };
}

test("activation follows the focused snapshot for A → B → C → A", async () => {
  const { tabs, events, send } = await setup();
  for (const id of [2, 3, 1]) await send(tabs.onActivated, active(id), { tabId: id, windowId: 4 });
  await send(tabs.onActivated, active(), { tabId: 50, windowId: 90 });
  assert.deepEqual(events.map(e => [e.type, e.state.tab.tabId]), [
    ["state_sync", 1], ["activity_changed", 2], ["activity_changed", 3], ["activity_changed", 1],
  ]);
});

test("100 selected tab changes and 1000 identical updates keep the latest context without duplicate events", async () => {
  const { tabs, events, send } = await setup();
  for (let i = 0; i < 100; i++) {
    const id = 2 - i % 2;
    await send(tabs.onActivated, active(id), { tabId: id, windowId: 4 });
  }
  for (let i = 0; i < 1_000; i++) tabs.onUpdated.emit(1, { title: "Example" }, liveTab);
  await setImmediate();
  assert.equal(events.length, 101);
  assert.ok(events.slice(1).every(event => event.type === "activity_changed"));
  assert.equal(events.at(-1).state.tab.tabId, 1);
});

test("active creation and an activation without URL wait for usable metadata", async () => {
  const { tabs, events, send } = await setup();
  await send(tabs.onCreated, unavailable("missing-url"), { ...liveTab, id: 2 });
  await send(tabs.onActivated, unavailable("missing-url"), { tabId: 2, windowId: 4 });
  await send(tabs.onUpdated, active(2), 2, { url: "https://example.test/" }, liveTab);
  assert.deepEqual(events.map(e => e.type), ["state_sync", "state_unavailable", "activity_started"]);
  assert.equal(events[1].state.reason, "missing-url");
  assert.equal(events[2].state.tab.tabId, 2);
});

test("background creation and inactive, private or unrelated updates do not trigger reads", async () => {
  const fixture = await setup();
  const { tabs, events, send } = fixture;
  await send(tabs.onCreated, active(2), { ...liveTab, active: false });
  for (const [changes, tab] of [
    [{ title: "Background" }, { ...liveTab, active: false }],
    [{ url: "https://example.test" }, { ...liveTab, incognito: true }],
    [{ audible: true }, liveTab],
  ]) {
    await send(tabs.onUpdated, active(2), 2, changes, tab);
  }
  assert.equal(fixture.reads, 1);
  assert.equal(events.length, 1);
});

test("navigation, title and status updates deduplicate and never use metadata from another window", async () => {
  const { tabs, events, send } = await setup();
  await send(tabs.onUpdated, active(), 9, { title: "Other window" }, { ...liveTab, windowId: 90 });
  await send(tabs.onUpdated, active(1, 4, "New title"), 1, { url: "https://example.test/page" }, liveTab);
  await send(tabs.onUpdated, active(1, 4, "New title"), 1, { title: "New title" }, liveTab);
  await send(tabs.onUpdated, active(1, 4, "New title"), 1, { status: "complete" }, liveTab);
  assert.deepEqual(events.map(e => [e.type, e.state.tab.title]), [
    ["state_sync", "Example"], ["metadata_updated", "New title"],
  ]);
});

test("closing background tabs and windows is silent, closing current objects refreshes the context", async () => {
  const { tabs, windows, events, send } = await setup();
  await send(tabs.onRemoved, active(), 9, { windowId: 4, isWindowClosing: false });
  await send(windows.onRemoved, active(), 90);
  await send(tabs.onRemoved, active(2), 1, { windowId: 4, isWindowClosing: false });
  await send(windows.onRemoved, active(3, 5), 4);
  await send(windows.onRemoved, unavailable("no-browser-window"), 5);
  assert.deepEqual(events.map(e => e.type), ["state_sync", "activity_changed", "activity_changed", "activity_stopped"]);
  assert.deepEqual(events.at(-1).state, { status: "inactive", reason: "no-browser-window" });
});

test("replacement and moving tabs between windows update IDs", async () => {
  const { tabs, events, send } = await setup();
  await send(tabs.onReplaced, active(2), 2, 1);
  await send(tabs.onDetached, active(3), 2, { oldWindowId: 4, oldPosition: 0 });
  await send(tabs.onAttached, active(2, 5), 2, { newWindowId: 5, newPosition: 0 });
  assert.deepEqual(events.map(e => [e.state.tab.tabId, e.state.tab.windowId]), [[1, 4], [2, 4], [3, 4], [2, 5]]);
});

test("window creation, loss and recovery of visible focus use the latest ordinary window", async () => {
  const { windows, events, send } = await setup();
  await send(windows.onCreated, active(2, 5), { id: 5, type: "normal" });
  await send(windows.onFocusChanged, active(2, 5), windows.WINDOW_ID_NONE);
  await send(windows.onFocusChanged, active(2, 5), windows.WINDOW_ID_NONE);
  await send(windows.onFocusChanged, active(2, 5, "Changed while away"), 5);
  await send(windows.onFocusChanged, active(2, 5, "Changed while away"), 5);
  await send(windows.onFocusChanged, unavailable("unsupported-window"), 10);
  assert.deepEqual(events.map(e => e.type), [
    "state_sync", "activity_changed", "activity_stopped", "activity_started", "state_unavailable",
  ]);
  assert.deepEqual(events[2].state, { status: "inactive", reason: "browser-unfocused" });
  assert.equal(events[3].state.tab.title, "Changed while away");
});
