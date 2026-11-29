import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const flush = () => new Promise(setImmediate);
let instance = 0;

const state = (revision, title) => ({
  type: "state",
  state: {
    revision, tabRevision: revision, preferences: { trackingEnabled: true, theme: "system" }, preferencesError: null,
    activity: { status: "active", tab: { tabId: 1, windowId: 2, title, domain: "example.com", occurredAtUtc: "2026-11-27T00:00:00.000Z" } },
    connection: { state: "connected", error: null, hostMode: "development" },
    buildMode: "development", extensionVersion: "0.1.0", diagnosticsEnabled: false,
  },
});

function tabReply(revision, title) {
  return { type: "tab", tabRevision: revision, result: { status: "available", tab: state(revision, title).state.activity.tab } };
}

async function open(t, sendMessage) {
  const elements = new Map();
  const original = new Map();
  const messages = {};
  const find = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        dataset: {}, classList: { toggle() {} }, setAttribute() {},
        addEventListener(type, callback) { this[type] = callback; },
        focus() { document.activeElement = this; },
        set innerHTML(_) { throw new Error("Popup must render text without HTML"); },
      });
    }
    return elements.get(id);
  };
  const chrome = {
    windows: { getCurrent: async () => ({ id: 2, focused: false }) },
    runtime: {
      connect() {
        return {
          onMessage: { addListener(callback) { messages.receive = callback; } },
          onDisconnect: { addListener() {} },
          disconnect() {},
        };
      },
      sendMessage,
    },
  };
  for (const [key, value] of Object.entries({
    document: { getElementById: find, documentElement: find("html"), body: find("body"),
      activeElement: find("body"), querySelectorAll: () => [] },
    window: { addEventListener(type, callback) { messages[type] = callback; } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    chrome,
  })) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  t.after(() => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await import(`../dist/popup.js?popup=${++instance}`);
  return { find, receive: messages.receive, close: messages.pagehide };
}

test("opening the popup shows the selected YouTube tab when Chrome focus is unconfirmed", async t => {
  const unfocused = state(4, "Unused");
  unfocused.state.activity = { status: "inactive", reason: "browser-unfocused" };
  const popup = await open(t, async request => {
    if (request.type === "get-state") return unfocused;
    assert.equal(request.windowId, 2);
    return {
      type: "tab", tabRevision: 4,
      result: {
        status: "available",
        tab: { ...state(4, "YouTube").state.activity.tab, domain: "www.youtube.com" },
      },
    };
  });
  await flush();
  assert.equal(popup.find("tab-title").textContent, "YouTube");
  assert.equal(popup.find("tab-detail").textContent, "www.youtube.com");
  assert.equal(popup.find("tracking").textContent, "Ожидание");
});

test("popup preserves the newer pushed snapshot when its earlier GET arrives late", async t => {
  let respond;
  const title = "<script>alert(1)</script> Кириллица 😀 漢字 " + "X".repeat(600);
  const popup = await open(t, command => command.type === "get-tab"
    ? Promise.resolve(tabReply(3, title)) : new Promise(resolve => { respond = resolve; }));
  popup.receive(state(3, title));
  respond(state(2, "Earlier tab"));
  await flush();
  assert.equal(popup.find("tab-title").textContent, title);
  assert.equal(popup.find("tab-detail").textContent, "example.com");
  assert.equal(popup.find("feedback").hidden, true);
});

test("popup reports inaccessible or malformed replies and keeps controls disabled without a snapshot", async t => {
  const popup = await open(t, async command => {
    if (command.type === "get-tab") return tabReply(8, "Recovery");
    throw new Error("No receiving end");
  });
  await flush();
  assert.match(popup.find("feedback").textContent, /Нет ответа/);
  assert.equal(popup.find("toggle-tracking").disabled, true);
  popup.receive({ unexpected: true });
  assert.equal(popup.find("reconnect").disabled, true);
  popup.receive(state(8, "Recovery"));
  await flush();
  assert.equal(popup.find("tab-title").textContent, "Recovery");
  assert.equal(popup.find("toggle-tracking").disabled, false);
  assert.equal(popup.find("feedback").hidden, true);
});

test("short tab switching bursts coalesce and late selected responses cannot replace the latest tab", async t => {
  const pending = [];
  const popup = await open(t, async command => command.type === "get-state" ? state(1, "First") :
    new Promise(resolve => pending.push(resolve)));
  await flush();
  assert.equal(pending.length, 1);
  popup.receive(state(2, "Second"));
  popup.receive(state(3, "Third"));
  assert.match(popup.find("tab-title").textContent, /Получение/);
  assert.equal(pending.length, 1);
  pending[0](tabReply(1, "First"));
  await flush();
  assert.equal(pending.length, 2);
  pending[1](tabReply(3, "Third"));
  await flush();
  assert.equal(popup.find("tab-title").textContent, "Third");
});

test("popup recovers when the selected-tab response is newer than its last state snapshot", async t => {
  let snapshots = 0;
  const popup = await open(t, async command => {
    if (command.type === "get-state") {
      snapshots++;
      return snapshots === 1 ? state(1, "Old") : state(2, "Current");
    }
    return tabReply(2, "Current");
  });
  await flush();
  assert.equal(popup.find("tab-title").textContent, "Current");
  assert.equal(popup.find("tracking").textContent, "Активно");
  assert.equal(snapshots, 2);
});

test("popup does not loop when state is still stale after a newer selected-tab response", async t => {
  const requests = [];
  const popup = await open(t, async command => {
    requests.push(command.type);
    return command.type === "get-state" ? state(1, "Old") : tabReply(2, "Current");
  });
  await flush();
  assert.equal(popup.find("tab-title").textContent, "Активная вкладка недоступна");
  assert.deepEqual(requests, ["get-state", "get-tab", "get-state"]);
});

test("the pause button reports a failed save and a live pause can be saved again", async t => {
  const changes = [];
  const popup = await open(t, async command => {
    if (command.type === "get-state") return state(1, "Active");
    if (command.type === "get-tab") return tabReply(1, "Active");
    changes.push(command);
    const paused = state(changes.length + 1, "Unused");
    paused.state.preferences.trackingEnabled = false;
    paused.state.activity = { status: "inactive", reason: "tracking-paused" };
    if (changes.length === 1) {
      paused.state.preferencesError = "pause-not-saved";
      popup.receive(paused);
      return { type: "error", code: "save-failed" };
    }
    return paused;
  });
  await flush();
  popup.find("toggle-tracking").click();
  assert.equal(popup.find("toggle-tracking").disabled, true);
  await flush();
  assert.match(popup.find("feedback").textContent, /Не удалось сохранить/);
  assert.equal(popup.find("tracking").textContent, "Пауза");
  assert.equal(popup.find("tracking-action").textContent, "Сохранить паузу");
  assert.equal(document.activeElement, popup.find("toggle-tracking"));
  popup.find("toggle-tracking").click();
  await flush();
  assert.equal(popup.find("tracking-action").textContent, "Возобновить отслеживание");
  assert.equal(popup.find("feedback").hidden, true);
  assert.deepEqual(changes, Array(2).fill({ type: "set-tracking", enabled: false }));
});

test("pausing while the popup awaits selected metadata discards the answer", async t => {
  let answer;
  const popup = await open(t, async command => command.type === "get-state" ? state(1, "Old") :
    new Promise(resolve => { answer = resolve; }));
  await flush();
  const paused = state(2, "Unused");
  paused.state.preferences.trackingEnabled = false;
  popup.receive(paused);
  answer(tabReply(1, "Old"));
  await flush();
  assert.match(popup.find("tab-title").textContent, /приостановлено/);
  assert.equal(popup.find("tab-detail").textContent, "Вкладки не считываются");
});

test("closing a popup does not render a selected-tab reply arriving after pagehide", async t => {
  let answer;
  const popup = await open(t, async command => command.type === "get-state" ? state(1, "Old") :
    new Promise(resolve => { answer = resolve; }));
  await flush();
  popup.close();
  answer(tabReply(1, "Late tab"));
  await flush();
  assert.match(popup.find("tab-title").textContent, /Получение/);
});

test("popup times out an unanswered request without leaving an empty panel", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const popup = await open(t, () => new Promise(() => {}));
  t.mock.timers.tick(6_000);
  await flush();
  assert.match(popup.find("feedback").textContent, /Нет ответа/);
  assert.equal(popup.find("toggle-tracking").disabled, true);
});

test("normal text, primary action and status colors meet WCAG AA contrast in both themes", () => {
  const css = readFileSync(new URL("../public/popup.css", import.meta.url), "utf8");
  const themes = [...css.matchAll(/(?:^|\n):root[^\n]*\{([^}]+)\}/gu)].slice(0, 2)
    .map(match => Object.fromEntries([...match[1].matchAll(/--([\w-]+): (#([a-f\d]{3}|[a-f\d]{6}));/giu)].map(entry => [entry[1], entry[3]])));
  assert.equal(themes.length, 2);
  function luminance(hex) {
    const rgb = hex.length === 3 ? [...hex].map(char => char + char) : hex.match(/../gu);
    const [r, g, b] = rgb.map(hexValue => {
      const value = Number.parseInt(hexValue, 16) / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  for (const theme of themes) {
    for (const [fore, back] of [
      ["text", "surface"], ["muted", "surface"], ["muted", "background"], ["muted", "subtle"],
      ["on-accent", "accent"], ["on-accent", "accent-hover"], ["accent", "accent-quiet"],
      ["success", "success-soft"], ["warning", "warning-soft"], ["danger", "danger-soft"],
    ]) {
      const [low, high] = [luminance(theme[fore]), luminance(theme[back])].sort((a, b) => a - b);
      assert.ok((high + .05) / (low + .05) >= 4.5, `${fore} on ${back}`);
    }
  }
});
