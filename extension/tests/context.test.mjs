import assert from "node:assert/strict";
import { test } from "node:test";
import { extractDomain, normalizeTab } from "../dist/context.js";

const urls = [
  ["https://github.com", "github.com"],
  ["http://example.com", "example.com"],
  ["https://github.com/b450b/DayTrace", "github.com"],
  ["https://www.youtube.com/watch?v=123", "www.youtube.com"],
  ["https://example.com/#section", "example.com"],
  ["https://example.com:8443/path", "example.com"],
  ["https://docs.google.com/document/123", "docs.google.com"],
  ["https://MAIL.GOOGLE.COM/mail", "mail.google.com"],
  ["http://localhost:3000", "localhost"],
  ["http://127.0.0.1:8080", "127.0.0.1"],
  ["http://[2001:0DB8::1]:8080/path", "[2001:db8::1]"],
  ["https://пример.рф/", "xn--e1afmkfd.xn--p1ai"],
  ["https://user:pass@example.com/path?token=123#section", "example.com"],
  ["chrome://settings/", null],
  ["chrome-extension://abc/index.html", null],
  ["file:///path/to/file.pdf", null],
  ["about:blank", null],
  ["data:text/html,Hello", null],
  ["javascript:void(0)", null],
  ["devtools://devtools/bundled/inspector.html", null],
  ["not a URL", null],
  ["https://", null],
  ["", null],
  [undefined, null],
];

for (const [url, domain] of urls) {
  test(`extractDomain: ${JSON.stringify(url)}`, () => {
    assert.equal(extractDomain(url), domain);
  });
}

const observedAt = new Date("2026-11-27T12:30:00+03:00");
const tab = {
  id: 15,
  windowId: 3,
  title: "  GitHub  ",
  url: "https://github.com/b450b/DayTrace?fixture=1#anchor",
  incognito: false,
};

test("normalizeTab returns only allowed fields and an ISO UTC timestamp", () => {
  assert.deepEqual(normalizeTab(tab, observedAt), {
    status: "available",
    tab: {
      tabId: 15,
      windowId: 3,
      title: "GitHub",
      domain: "github.com",
      occurredAtUtc: "2026-11-27T09:30:00.000Z",
    },
  });
});

for (const [name, changes, reason] of [
  ["missing tab ID", { id: undefined }, "missing-tab-id"],
  ["sentinel tab ID", { id: -1 }, "missing-tab-id"],
  ["missing window ID", { windowId: undefined }, "missing-window-id"],
  ["missing URL", { url: undefined }, "missing-url"],
  ["blank URL", { url: "   " }, "missing-url"],
  ["unsupported URL", { url: "chrome://settings/" }, "unsupported-url"],
  ["malformed URL", { url: "broken" }, "unsupported-url"],
  ["incognito", { incognito: true }, "incognito"],
]) {
  test(`normalizeTab rejects ${name}`, () => {
    assert.deepEqual(normalizeTab({ ...tab, ...changes }, observedAt), {
      status: "unavailable", reason,
    });
  });
}

for (const [name, title, expected] of [
  ["missing title", undefined, null],
  ["blank title", " \t ", null],
  ["Cyrillic title", "  Документация DayTrace  ", "Документация DayTrace"],
  ["Unicode and emoji", "  工程 🧪 ñ  ", "工程 🧪 ñ"],
  ["full URL in title", `Redirect to ${tab.url}`, null],
]) {
  test(`normalizeTab handles ${name}`, () => {
    const result = normalizeTab({ ...tab, title }, observedAt);
    assert.equal(result.status, "available");
    assert.equal(result.tab.title, expected);
  });
}
