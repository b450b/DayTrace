import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createActivityTracker } from "../dist/activity-tracker.js";

const time = "2026-11-27T09:30:00.000Z";
const later = "2026-11-27T09:30:01.000Z";
const snapshot = (changes = {}) => ({
  status: "available",
  tab: { tabId: 1, windowId: 4, domain: "example.test", title: "Example", occurredAtUtc: time, ...changes },
});
const unavailable = reason => ({ status: "unavailable", reason });

function setup(read) {
  const events = [];
  let result = snapshot();
  const tracker = createActivityTracker(read ?? (async () => result), event => events.push(event), () => later);
  return {
    events, tracker,
    async refresh(value) {
      result = value;
      tracker.refresh();
      await setImmediate();
    },
  };
}

for (const [name, result, state] of [
  ["active", snapshot(), { status: "active", tab: snapshot().tab }],
  ["unfocused", unavailable("no-focused-window"), { status: "inactive", reason: "browser-unfocused" }],
  ["no window", unavailable("no-browser-window"), { status: "inactive", reason: "no-browser-window" }],
  ["API unavailable", unavailable("api-error"), { status: "unknown", reason: "api-error" }],
]) {
  test(`initialization publishes exactly one sync when ${name}`, async () => {
    const { events, refresh } = setup();
    await refresh(result);
    await refresh(result);
    assert.deepEqual(events, [{ type: "state_sync", state, occurredAtUtc: state.tab ? time : later }]);
  });
}

test("focus return, tab and window changes, metadata and focus loss have distinct transitions", async () => {
  const { events, tracker, refresh } = setup();
  await refresh(unavailable("no-focused-window"));
  await refresh(snapshot());
  await refresh(snapshot({ tabId: 2 }));
  await refresh(snapshot({ tabId: 2, windowId: 5 }));
  await refresh(snapshot({ tabId: 2, windowId: 5, domain: "other.test" }));
  await refresh(snapshot({ tabId: 2, windowId: 5, domain: "other.test", title: "New title" }));
  tracker.loseFocus();
  tracker.loseFocus();
  await refresh(unavailable("no-browser-window"));
  await refresh(snapshot({ tabId: 2, windowId: 5, domain: "other.test", title: "New title" }));
  await refresh(snapshot({ tabId: 2, windowId: 5, domain: "other.test", title: "New title", occurredAtUtc: later }));
  assert.deepEqual(events.map(e => e.type), [
    "state_sync", "activity_started", "activity_changed", "activity_changed",
    "activity_changed", "metadata_updated", "activity_stopped", "activity_started",
  ]);
  assert.deepEqual(events[6].state, { status: "inactive", reason: "browser-unfocused" });
  assert.equal(events.at(-1).state.tab.domain, "other.test");
});

test("identical snapshots with different timestamps do not duplicate context", async () => {
  const { events, refresh } = setup();
  await refresh(snapshot());
  await refresh(snapshot({ occurredAtUtc: later }));
  await refresh(snapshot());
  assert.deepEqual(events.map(e => e.type), ["state_sync"]);
});

for (const reason of ["unsupported-url", "missing-url", "navigation-pending", "unsupported-window", "incognito", "no-active-tab"]) {
  test(`${reason} removes the active context and allows a later return`, async () => {
    const { events, refresh } = setup();
    await refresh(snapshot());
    await refresh(unavailable(reason));
    await refresh(unavailable(reason));
    await refresh(snapshot());
    assert.deepEqual(events.map(e => e.type), ["state_sync", "state_unavailable", "activity_started"]);
    assert.deepEqual(events[1].state, { status: "unavailable", reason });
  });
}

test("API rejection means unknown, and recovery is a sync", async () => {
  const values = [snapshot(), new Error("Private API detail"), snapshot({ tabId: 2 })];
  const { events, tracker } = setup(async () => {
    const value = values.shift();
    if (value instanceof Error) throw value;
    return value;
  });
  for (let i = 0; i < 3; i++) {
    tracker.refresh();
    await setImmediate();
  }
  assert.deepEqual(events.map(e => e.type), ["state_sync", "state_unavailable", "state_sync"]);
  assert.deepEqual(events[1].state, { status: "unknown", reason: "api-error" });
  assert.equal(events[2].state.tab.tabId, 2);
});

test("reload uses current Chrome data, and explicit sync is never activity_started", async () => {
  const before = setup();
  await before.refresh(snapshot());
  const after = setup(async () => snapshot({ tabId: 2 }));
  after.tracker.sync();
  await setImmediate();
  after.tracker.sync();
  await setImmediate();
  assert.deepEqual(after.events.map(e => [e.type, e.state.tab.tabId]), [["state_sync", 2], ["state_sync", 2]]);
});

test("same-context navigation retains confirmed metadata without emitting extra updates", async () => {
  const { events, refresh } = setup();
  await refresh(snapshot());
  await refresh({ ...snapshot({ title: null }), titlePending: true });
  await refresh(snapshot({ occurredAtUtc: later }));
  await refresh(snapshot({ title: "New page" }));
  await refresh({ ...snapshot({ domain: "different.test", title: null }), titlePending: true });
  await refresh(snapshot({ domain: "different.test", title: "Different site" }));
  assert.deepEqual(events.map(e => [e.type, e.state.tab.title]), [
    ["state_sync", "Example"], ["metadata_updated", "New page"],
    ["activity_changed", null], ["metadata_updated", "Different site"],
  ]);
});

function pendingReads() {
  const reads = [];
  const harness = setup(() => {
    const deferred = Promise.withResolvers();
    reads.push(deferred);
    return deferred.promise;
  });
  return { reads, ...harness };
}

for (const [name, settleOld, newest] of [
  ["activation during initialization", request => request.resolve(snapshot()), snapshot({ tabId: 2 })],
  ["window switch", request => request.resolve(snapshot()), snapshot({ tabId: 2, windowId: 5 })],
  ["tab closure", request => request.resolve(snapshot()), unavailable("no-active-tab")],
  ["late API rejection", request => request.reject(new Error("stale")), snapshot({ tabId: 2 })],
]) {
  test(`newer result wins after ${name}`, async () => {
    const { tracker, reads, events } = pendingReads();
    tracker.sync();
    tracker.refresh();
    reads[1].resolve(newest);
    await setImmediate();
    settleOld(reads[0]);
    await setImmediate();
    assert.deepEqual(events.map(e => [e.type, e.state]), [[
      "state_sync", newest.status === "available" ? { status: "active", tab: newest.tab } : newest,
    ]]);
  });
}

test("focus loss invalidates old reads and drops a pending refresh", async () => {
  const { tracker, reads, events } = pendingReads();
  tracker.sync();
  reads[0].resolve(snapshot());
  await setImmediate();
  tracker.refresh();
  tracker.refresh();
  tracker.refresh();
  tracker.loseFocus();
  reads[1].resolve(snapshot());
  reads[2].resolve(snapshot());
  await setImmediate();
  assert.equal(reads.length, 3);
  assert.deepEqual(events.map(e => e.type), ["state_sync", "activity_stopped"]);
  tracker.refresh();
  reads[3].resolve(snapshot());
  await setImmediate();
  assert.equal(events.at(-1).type, "activity_started");
});

test("a burst keeps two live reads and one pending refresh for the newest input", async () => {
  const { tracker, reads, events } = pendingReads();
  tracker.sync();
  for (let i = 0; i < 10; i++) tracker.refresh();
  assert.equal(reads.length, 2);
  reads[0].resolve(snapshot({ tabId: 1 }));
  await setImmediate();
  assert.equal(reads.length, 3);
  reads[2].resolve(snapshot({ tabId: 3 }));
  reads[1].resolve(snapshot({ tabId: 2 }));
  await setImmediate();
  assert.deepEqual(events.map(e => [e.type, e.state.tab.tabId]), [["state_sync", 3]]);
});
