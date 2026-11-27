import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const flush = () => new Promise(setImmediate);
let instance = 0;

const state = (revision, title) => ({
  type: "state",
  state: {
    revision, preferences: { trackingEnabled: true, theme: "system" }, preferencesError: null,
    activity: { status: "active", tab: { tabId: 1, windowId: 2, title, domain: "example.com", occurredAtUtc: "2026-11-27T00:00:00.000Z" } },
    connection: { state: "connected", error: null, hostMode: "development" },
    buildMode: "development", extensionVersion: "0.1.0", diagnosticsEnabled: false,
  },
});

async function open(t, sendMessage) {
  const elements = new Map();
  const original = new Map();
  const messages = {};
  const find = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        dataset: {}, classList: { toggle() {} }, setAttribute() {}, addEventListener() {},
        set innerHTML(_) { throw new Error("Popup must render text without HTML"); },
      });
    }
    return elements.get(id);
  };
  const chrome = {
    runtime: {
      connect() {
        return {
          onMessage: { addListener(callback) { messages.receive = callback; } },
          onDisconnect: { addListener() {} },
        };
      },
      sendMessage,
    },
  };
  for (const [key, value] of Object.entries({
    document: { getElementById: find, documentElement: find("html"), querySelectorAll: () => [] },
    window: { addEventListener() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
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
  return { find, receive: messages.receive };
}

test("popup preserves the newer pushed snapshot when its earlier GET arrives late", async t => {
  let respond;
  const popup = await open(t, () => new Promise(resolve => { respond = resolve; }));
  const title = "<script>alert(1)</script> Кириллица 😀 漢字 " + "X".repeat(600);
  popup.receive(state(3, title));
  respond(state(2, "Earlier tab"));
  await flush();
  assert.equal(popup.find("tab-title").textContent, title);
  assert.equal(popup.find("tab-detail").textContent, "example.com");
  assert.equal(popup.find("feedback").hidden, true);
});

test("popup reports inaccessible or malformed replies and keeps controls disabled without a snapshot", async t => {
  const popup = await open(t, async () => { throw new Error("No receiving end"); });
  await flush();
  assert.match(popup.find("feedback").textContent, /Нет ответа/);
  assert.equal(popup.find("toggle-tracking").disabled, true);
  popup.receive({ unexpected: true });
  assert.equal(popup.find("reconnect").disabled, true);
  popup.receive(state(8, "Recovery"));
  assert.equal(popup.find("tab-title").textContent, "Recovery");
  assert.equal(popup.find("toggle-tracking").disabled, false);
  assert.equal(popup.find("feedback").hidden, true);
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
