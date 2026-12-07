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
    revision: 4, tabRevision: 4, preferences: { trackingEnabled: true, theme: "system" }, preferencesError: null,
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
    { type: "get-state" }, { type: "get-tab", windowId: 2 }, { type: "reconnect" }, { type: "set-theme", theme: "dark" },
    { type: "set-tracking", enabled: false }, { type: "set-diagnostics", enabled: true },
  ]) assert.deepEqual(parsePopupRequest(request), request);

  for (const request of [
    undefined, [], "get-state", { type: "unknown" }, { type: "get-state", extra: true },
    { type: "set-tracking", enabled: "false" }, { type: "set-theme", theme: "sepia" },
    { type: "set-theme", theme: "light", extra: true }, { type: "set-diagnostics" },
    { type: "get-tab", windowId: -1 }, { type: "get-tab", windowId: 1.5 }, { type: "get-tab" },
  ]) assert.equal(parsePopupRequest(request), undefined);
});

test("popup validates snapshots and safe errors before rendering", () => {
  assert.deepEqual(parsePopupReply(reply), reply);
  assert.deepEqual(parsePopupReply({ type: "error", code: "save-failed" }), { type: "error", code: "save-failed" });
  for (const patch of [
    { revision: -1 }, { revision: "4" }, { tabRevision: -1 }, { buildMode: "unexpected" },
    { activity: { status: "active", tab: { title: 1 } } },
    { connection: { state: "connected", hostMode: "desktop", error: null } },
    { preferencesError: "raw error" }, { preferences: { theme: "dark", trackingEnabled: "true" } },
  ]) assert.equal(parsePopupReply({ ...reply, state: { ...reply.state, ...patch } }), undefined);
  assert.equal(parsePopupReply({ type: "error", code: "stack trace" }), undefined);
});

test("popup distinguishes a connected Windows app from a test Host and a Host waiting for the app", () => {
  const phase = (state, hostMode = null, error = null) => connectionView({ state, hostMode, error });
  assert.match(phase("connected", "development").title, /Тестовый хост/);
  assert.match(phase("connected", "production").title, /DayTrace подключён/);
  assert.match(connectionView({ state: "handshaking", hostMode: null, error: null }, true).title, /Ожидаем DayTrace/);
  assert.match(phase("waiting", null, "desktop-unavailable").title, /DayTrace недоступно/);
  assert.match(phase("waiting", null, "host-not-found").title, /не найден/);
  assert.match(phase("blocked", null, "incompatible-version").title, /Несовместимая/);
  assert.match(phase("disabled").title, /отключена/);
  for (const state of ["connecting", "handshaking", "synchronizing", "waiting"]) assert.equal(phase(state).tone, "warning");
});

test("popup maps paused, unfocused, unavailable, initializing and API error states without reusing old metadata", () => {
  const inactive = { status: "inactive", reason: "browser-unfocused" };
  const missing = reason => ({ status: "unavailable", reason });
  assert.match(activityView(false, active).title, /приостановлено/);
  assert.match(activityView(true, inactive, missing("no-focused-window")).title, /фокусе/);
  assert.match(activityView(true, active, missing("unsupported-url")).title, /Служебная/);
  assert.match(activityView(true, active, missing("no-active-tab")).title, /недоступна/);
  assert.match(activityView(true, active, missing("incognito")).title, /недоступна/);
  assert.match(activityView(undefined).title, /Получение/);
  assert.match(activityView(true, inactive).title, /Получение/);
  assert.match(activityView(true, inactive, missing("api-error")).title, /Не удалось/);
  assert.equal(activityView(false, active).domain, false);
  assert.equal(activityView(false, active).detail.includes(tab.domain), false);
});

test("popup keeps long Unicode and HTML-like titles as literal values and handles missing text", () => {
  const selected = { status: "available", tab };
  assert.equal(activityView(true, active, selected).title, tab.title);
  assert.equal(activityView(true, active, selected).detail, tab.domain);
  const noTitle = { status: "available", tab: { ...tab, title: null, domain: "" } };
  assert.equal(activityView(true, active, noTitle).title, "Страница без заголовка");
  assert.equal(activityView(true, active, noTitle).domain, false);
});

test("only a matching tracked window, tab and domain are shown as active", () => {
  const view = patch => activityView(true, active, { status: "available", tab: { ...tab, ...patch } });
  assert.equal(view({}).tracking, "Активно");
  for (const patch of [{ windowId: 99 }, { tabId: 99 }, { domain: "other.example" }]) {
    assert.equal(view(patch).tracking, "Ожидание");
  }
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
