import assert from "node:assert/strict";
import { test } from "node:test";
import { getActiveTabInfo, getSelectedTabInfo } from "../dist/active-tab.js";

const window = { id: 3, type: "normal", state: "normal", focused: true, incognito: false };
const tab = {
  id: 15, windowId: 3, active: true, incognito: false,
  title: "Docs", url: "https://docs.example.com/old",
};

function mockApi({
  getLastFocused = async () => window,
  getAll = async () => [window],
  getWindow = async () => window,
  query = async () => [tab],
  getTab = async () => tab,
} = {}) {
  return { windows: { getLastFocused, get: getWindow, getAll }, tabs: { query, get: getTab } };
}

test("queries the focused window and uses freshly read metadata", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-27T09:30:00.000Z") });
  const api = mockApi({
    query: async (options) => {
      assert.deepEqual(options, { active: true, windowId: 3 });
      return [tab];
    },
    getTab: async (id) => {
      assert.equal(id, 15);
      return { ...tab, url: "https://docs.example.net/new", title: "Latest" };
    },
    getWindow: async (id) => {
      assert.equal(id, 3);
      return window;
    },
  });
  assert.deepEqual(await getActiveTabInfo(api), {
    status: "available",
    tab: { tabId: 15, windowId: 3, title: "Latest", domain: "docs.example.net",
      occurredAtUtc: "2026-11-27T09:30:00.000Z" },
  });
});

for (const [name, candidate, reason] of [
  ["absent window", undefined, "no-focused-window"],
  ["unfocused window", { ...window, focused: false }, "no-focused-window"],
  ["minimized window", { ...window, state: "minimized" }, "no-focused-window"],
  ["popup window", { ...window, type: "popup" }, "unsupported-window"],
  ["missing window ID", { ...window, id: undefined }, "missing-window-id"],
  ["incognito window", { ...window, incognito: true }, "incognito"],
]) {
  test(`rejects ${name} before querying tabs`, async (t) => {
    const query = t.mock.fn(async () => [tab]);
    assert.deepEqual(await getActiveTabInfo(mockApi({ getLastFocused: async () => candidate, query })),
      { status: "unavailable", reason });
    assert.equal(query.mock.callCount(), 0);
  });
}

for (const [name, candidates, reason] of [
  ["empty result", [], "no-active-tab"],
  ["inactive tab", [{ ...tab, active: false }], "no-active-tab"],
  ["tab without an ID", [{ ...tab, id: undefined }], "missing-tab-id"],
  ["tab without a window ID", [{ ...tab, windowId: undefined }], "missing-window-id"],
  ["tab in a different window", [{ ...tab, windowId: 4 }], "tab-changed"],
  ["incognito tab", [{ ...tab, incognito: true }], "incognito"],
]) {
  test(`rejects ${name} before reading the tab again`, async (t) => {
    const getTab = t.mock.fn(async () => tab);
    assert.deepEqual(await getActiveTabInfo(mockApi({ query: async () => candidates, getTab })),
      { status: "unavailable", reason });
    assert.equal(getTab.mock.callCount(), 0);
  });
}

for (const [name, overrides, reason] of [
  ["the window loses focus", { getWindow: async () => ({ ...window, focused: false }) }, "no-focused-window"],
  ["the tab becomes inactive", { getTab: async () => ({ ...tab, active: false }) }, "tab-changed"],
  ["the tab moves to another window", { getTab: async () => ({ ...tab, windowId: 4 }) }, "tab-changed"],
  ["the refreshed tab is incognito", { getTab: async () => ({ ...tab, incognito: true }) }, "incognito"],
  ["the window closes", { getWindow: async () => { throw new Error("No window with id: 3"); } }, "api-error"],
  ["the tab closes", { getTab: async () => { throw new Error("No tab with id: 15"); } }, "api-error"],
  ["Chrome rejects the query", { query: async () => { throw new Error("URL https://example.com/?private=1"); } }, "api-error"],
]) {
  test(`returns a safe result when ${name}`, async () => {
    assert.deepEqual(await getActiveTabInfo(mockApi(overrides)), { status: "unavailable", reason });
  });
}

test("each call reads the current tab without retaining previous metadata", async () => {
  let currentTab = tab;
  const api = mockApi({ query: async () => [currentTab], getTab: async () => currentTab });
  const first = await getActiveTabInfo(api);
  currentTab = { ...tab, id: 16, url: "https://example.net/" };
  const second = await getActiveTabInfo(api);
  assert.equal(first.tab.tabId, 15);
  assert.equal(second.tab.tabId, 16);
  assert.equal(second.tab.domain, "example.net");
});

test("a committed domain change does not expose the old title while loading", async () => {
  const getTab = async () => ({ ...tab, status: "loading", url: "https://example.net/" });
  const result = await getActiveTabInfo(mockApi({ getTab }));
  assert.equal(result.status, "available");
  assert.equal(result.titlePending, true);
  assert.equal(result.tab.domain, "example.net");
  assert.equal(result.tab.title, null);
});

test("an uncommitted cross-domain navigation invalidates the old context", async () => {
  const getTab = async () => ({ ...tab, status: "loading", pendingUrl: "https://example.net/" });
  assert.deepEqual(await getActiveTabInfo(mockApi({ getTab })),
    { status: "unavailable", reason: "navigation-pending" });
});

test("distinguishes no remaining windows from a rejected query with windows present", async () => {
  const getLastFocused = async () => { throw new Error("No last focused window"); };
  assert.deepEqual(await getActiveTabInfo(mockApi({ getLastFocused, getAll: async () => [] })),
    { status: "unavailable", reason: "no-browser-window" });
  assert.deepEqual(await getActiveTabInfo(mockApi({ getLastFocused })),
    { status: "unavailable", reason: "api-error" });
});

test("display reads the requested unfocused window while activity still requires confirmed focus", async () => {
  const otherWindow = { ...window, id: 6, focused: false };
  const otherTab = { ...tab, id: 24, windowId: 6, title: "GitHub", url: "https://github.com/example" };
  const api = mockApi({
    getLastFocused: async () => otherWindow,
    getWindow: async id => { assert.equal(id, 6); return otherWindow; },
    query: async query => { assert.deepEqual(query, { active: true, windowId: 6 }); return [otherTab]; },
    getTab: async id => { assert.equal(id, 24); return otherTab; },
  });
  assert.deepEqual(await getActiveTabInfo(api), { status: "unavailable", reason: "no-focused-window" });
  const displayed = await getSelectedTabInfo(6, api);
  assert.equal(displayed.status, "available");
  assert.equal(displayed.tab.title, "GitHub");
  assert.equal(displayed.tab.domain, "github.com");
  assert.equal(displayed.tab.windowId, 6);
});

for (const [label, overrides, reason] of [
  ["wrong window", { getWindow: async () => ({ ...window, id: 4 }) }, "no-browser-window"],
  ["private window", { getWindow: async () => ({ ...window, incognito: true }) }, "incognito"],
  ["last selected tab changed", { getTab: async () => ({ ...tab, active: false }) }, "tab-changed"],
  ["private tab", { query: async () => [{ ...tab, incognito: true }] }, "incognito"],
  ["no selected tab", { query: async () => [] }, "no-active-tab"],
  ["ambiguous selection", { query: async () => [tab, { ...tab, id: 25 }] }, "no-active-tab"],
  ["internal page", { getTab: async () => ({ ...tab, url: "chrome://settings/" }) }, "unsupported-url"],
  ["API rejection", { getWindow: async () => { throw new Error("Window query failed"); } }, "api-error"],
]) {
  test(`display excludes ${label}`, async () => {
    assert.deepEqual(await getSelectedTabInfo(3, mockApi(overrides)), { status: "unavailable", reason });
  });
}
