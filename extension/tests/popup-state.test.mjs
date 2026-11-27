import assert from "node:assert/strict";
import test from "node:test";
import { createActivityTracker } from "../dist/activity-tracker.js";
import { getActiveTabInfo } from "../dist/active-tab.js";
import { parsePopupReply, parsePopupRequest } from "../dist/popup-messages.js";
import { activityView, connectionView } from "../dist/popup-view.js";
import { readPreferences } from "../dist/user-preferences.js";

const observed = "2026-11-27T06:00:00.000Z";
const tab = {
  tabId: 7, windowId: 2, title: "<script>unexpected()</script> Кириллица 😀 漢字 " + "X".repeat(600),
  domain: "example.com", occurredAtUtc: observed,
};
const active = { status: "active", tab };
const reply = {
  type: "state",
  state: {
    revision: 4, preferences: { trackingEnabled: true, theme: "system" }, preferencesError: null,
    activity: active, connection: { state: "connected", hostMode: "development", error: null },
    buildMode: "development", extensionVersion: "0.1.0", diagnosticsEnabled: false,
  },
};

test("preferences normalize missing or corrupted values and preserve all three themes and pause", () => {
  for (const stored of [undefined, {}, { theme: "sepia" }]) {
    assert.deepEqual(readPreferences(stored), { theme: "system", trackingEnabled: true });
  }
  for (const stored of [null, 5, [], { theme: "sepia", trackingEnabled: "false" }]) {
    assert.deepEqual(readPreferences(stored), { theme: "system", trackingEnabled: false });
  }
  for (const theme of ["system", "light", "dark"]) {
    assert.deepEqual(readPreferences({ theme, trackingEnabled: false }), { theme, trackingEnabled: false });
  }
  assert.deepEqual(readPreferences({ theme: "bad", trackingEnabled: false }), { theme: "system", trackingEnabled: false });
});

test("popup accepts exact internal requests and rejects unrecognized keys, modes and argument types", () => {
  for (const request of [
    { type: "get-state" }, { type: "reconnect" }, { type: "set-theme", theme: "dark" },
    { type: "set-tracking", enabled: false }, { type: "set-diagnostics", enabled: true },
  ]) assert.deepEqual(parsePopupRequest(request), request);

  for (const request of [
    undefined, [], "get-state", { type: "unknown" }, { type: "get-state", extra: true },
    { type: "set-tracking", enabled: "false" }, { type: "set-theme", theme: "sepia" },
    { type: "set-theme", theme: "light", extra: true }, { type: "set-diagnostics" },
  ]) assert.equal(parsePopupRequest(request), undefined);
});

test("popup validates snapshots and safe errors before rendering", () => {
  assert.deepEqual(parsePopupReply(reply), reply);
  assert.deepEqual(parsePopupReply({ type: "error", code: "save-failed" }), { type: "error", code: "save-failed" });
  for (const patch of [
    { revision: -1 }, { revision: "4" }, { buildMode: "unexpected" },
    { activity: { status: "active", tab: { title: 1 } } },
    { connection: { state: "connected", hostMode: "desktop", error: null } },
    { preferencesError: "raw error" }, { preferences: { theme: "dark", trackingEnabled: "true" } },
  ]) assert.equal(parsePopupReply({ ...reply, state: { ...reply.state, ...patch } }), undefined);
  assert.equal(parsePopupReply({ type: "error", code: "stack trace" }), undefined);
});

test("popup describes development and production Host without claiming Desktop is connected", () => {
  const phase = (state, hostMode = null, error = null) => connectionView({ state, hostMode, error });
  assert.match(phase("connected", "development").title, /Тестовый хост/);
  assert.match(phase("connected", "production").title, /BrowserHost/);
  assert.match(phase("connected", "production").detail, /не подтверждена/);
  assert.match(phase("waiting", null, "desktop-unavailable").title, /DayTrace недоступно/);
  assert.match(phase("waiting", null, "host-not-found").title, /не найден/);
  assert.match(phase("blocked", null, "incompatible-version").title, /Несовместимая/);
  assert.match(phase("disabled").title, /отключена/);
  for (const state of ["connecting", "handshaking", "synchronizing", "waiting"]) assert.equal(phase(state).tone, "warning");
});

test("popup maps paused, unfocused, unavailable, initializing and API error states without reusing old metadata", () => {
  assert.match(activityView(false, active).title, /приостановлено/);
  assert.match(activityView(true, { status: "inactive", reason: "browser-unfocused" }).title, /фокусе/);
  assert.match(activityView(true, { status: "unavailable", reason: "unsupported-url" }).title, /Служебная/);
  assert.match(activityView(true, { status: "unavailable", reason: "no-active-tab" }).title, /недоступна/);
  assert.match(activityView(true, { status: "unavailable", reason: "incognito" }).title, /недоступна/);
  assert.match(activityView(undefined).title, /Получение/);
  assert.match(activityView(true, { status: "unknown", reason: "api-error" }).title, /Не удалось/);
  assert.equal(activityView(false, active).domain, false);
  assert.equal(activityView(false, active).detail.includes(tab.domain), false);
});

test("popup keeps long Unicode and HTML-like titles as literal values and handles missing text", () => {
  assert.equal(activityView(true, active).title, tab.title);
  assert.equal(activityView(true, active).detail, tab.domain);
  assert.equal(activityView(true, { status: "active", tab: { ...tab, title: null, domain: "" } }).title, "Страница без заголовка");
  assert.equal(activityView(true, { status: "active", tab: { ...tab, title: null, domain: "" } }).domain, false);
});

test("disabling tracking cancels stale reads, publishes a stop and sends a metadata-free sync", async () => {
  const reads = [];
  const events = [];
  const tracker = createActivityTracker(signal => new Promise(resolve => reads.push({ signal, resolve })), event => events.push(event));
  tracker.sync();
  tracker.setEnabled(false);
  tracker.setEnabled(false);
  tracker.refresh();
  tracker.loseFocus();
  tracker.sync();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].signal.aborted, true);
  reads[0].resolve({ status: "available", tab });
  await new Promise(setImmediate);
  assert.deepEqual(events.map(event => event.type), ["activity_stopped", "state_sync"]);
  assert.deepEqual(tracker.getState(), { status: "inactive", reason: "tracking-paused" });
  tracker.setEnabled(true);
  assert.equal(reads.length, 2);
  assert.equal(reads[1].signal.aborted, false);
  reads[1].resolve({ status: "available", tab: { ...tab, title: "Fresh page" } });
  await new Promise(setImmediate);
  assert.equal(events.at(-1).type, "state_sync");
  assert.equal(events.at(-1).state.tab.title, "Fresh page");
});

test("aborted window lookup never advances to querying tab metadata", async () => {
  const controller = new AbortController();
  let resolveWindow;
  let tabCalls = 0;
  const reading = getActiveTabInfo({
    windows: { getLastFocused: () => new Promise(resolve => { resolveWindow = resolve; }) },
    tabs: { query: () => { tabCalls++; return []; } },
  }, controller.signal);
  controller.abort();
  resolveWindow({ id: 2, type: "normal", focused: true });
  assert.deepEqual(await reading, { status: "unavailable", reason: "api-error" });
  assert.equal(tabCalls, 0);
});
