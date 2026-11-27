import { getActiveTabInfo, getSelectedTabInfo } from "./active-tab.js";
import { createActivityTracker, type ActivityEvent } from "./activity-tracker.js";
import { registerBrowserEvents } from "./browser-events.js";
import { nativeHostMode, nativeHostName } from "./native-host-config.js";
import { createNativeTransport, RECONNECT_ALARM } from "./native-messaging.js";
import { parsePopupRequest, POPUP_CHANNEL, POPUP_PATH, type PopupReply, type PopupRequest, type PopupState } from "./popup-messages.js";
import { PREFERENCES_KEY, readPreferences, type UserPreferences } from "./user-preferences.js";

let preferences: UserPreferences | null = null;
let preferencesError: PopupState["preferencesError"] = null;
let verbose = false;
let revision = 0;
let tabRevision = 0;
let selectedTabReads = new AbortController();
let operations = Promise.resolve();
const subscribers = new Set<chrome.runtime.Port>();
const extensionVersion = chrome.runtime.getManifest().version;

function snapshot(): PopupState {
  return {
    revision, tabRevision, preferences, preferencesError, extensionVersion,
    activity: tracker.getState(),
    connection: transport?.getSnapshot() ?? { state: "disabled", error: null, hostMode: null },
    buildMode: nativeHostMode, diagnosticsEnabled: verbose,
  };
}

function sendState(port: chrome.runtime.Port): void {
  try {
    port.postMessage({ type: "state", state: snapshot() } satisfies PopupReply);
  } catch {
    subscribers.delete(port);
  }
}

function notify(): void {
  revision++;
  for (const port of subscribers) sendState(port);
}

function invalidateSelectedTab(): void {
  tabRevision++;
  selectedTabReads.abort();
  selectedTabReads = new AbortController();
}

function publishActivityEvent(event: ActivityEvent): void {
  transport?.publish(event);
  const { type, state } = event;
  const summary = state.status === "active" ? "active" : `${state.status}: ${state.reason}`;
  const log = state.status === "unknown" ? console.warn : console.info;
  if (verbose) log(`[DayTrace] ${type} (${summary})`, event);
  else log(`[DayTrace] ${type} (${summary})`);
  notify();
}

const tracker = createActivityTracker(signal => getActiveTabInfo(chrome, signal), publishActivityEvent, undefined, false);
const transport = nativeHostName === null ? undefined : createNativeTransport({
  hostName: nativeHostName, hostMode: nativeHostMode, requestSync: tracker.sync,
  runtime: chrome.runtime, alarms: chrome.alarms, storage: chrome.storage.session, onChange: notify,
});
registerBrowserEvents({
  ...tracker,
  refresh() {
    if (!tracker.isEnabled()) return;
    invalidateSelectedTab();
    tracker.refresh();
    notify();
  },
});
chrome.alarms.onAlarm.addListener(({ name }) => transport?.onRetryAlarm(name));

function fromPopup(sender?: chrome.runtime.MessageSender): boolean {
  return sender?.id === chrome.runtime.id && sender?.url === chrome.runtime.getURL(POPUP_PATH) &&
    !sender.tab?.incognito;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== POPUP_CHANNEL || !fromPopup(port.sender)) return;
  subscribers.add(port);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    subscribers.delete(port);
  });
  sendState(port);
});

async function execute(request: PopupRequest): Promise<PopupReply> {
  const current = preferences;
  if (!current) return { type: "error", code: "command-failed" };
  if (request.type === "get-tab") {
    const requestedAt = tabRevision;
    const signal = selectedTabReads.signal;
    const result = current.trackingEnabled ? await getSelectedTabInfo(request.windowId, chrome, signal) : null;
    return { type: "tab", tabRevision: requestedAt, result: signal.aborted ? null : result };
  }
  if (request.type === "reconnect") {
    if (!transport) return { type: "error", code: "command-failed" };
    await transport.reconnect();
  } else if (request.type === "set-diagnostics") {
    if (nativeHostMode !== "development") return { type: "error", code: "invalid-command" };
    verbose = request.enabled;
    console.info(`[DayTrace] Detailed diagnostics ${verbose ? "enabled" : "disabled"}`);
    if (verbose) tracker.sync();
    notify();
  } else if (request.type === "set-tracking" || request.type === "set-theme") {
    const next = request.type === "set-tracking"
      ? { ...current, trackingEnabled: request.enabled } : { ...current, theme: request.theme };
    if (!next.trackingEnabled && current.trackingEnabled) {
      preferences = next;
      invalidateSelectedTab();
      tracker.setEnabled(false);
    }
    try {
      await chrome.storage.local.set({ [PREFERENCES_KEY]: next });
    } catch {
      if (request.type === "set-tracking" && !request.enabled) preferencesError = "pause-not-saved";
      notify();
      return { type: "error", code: "save-failed" };
    }
    preferences = next;
    preferencesError = null;
    if (tracker.isEnabled() !== next.trackingEnabled) invalidateSelectedTab();
    tracker.setEnabled(next.trackingEnabled);
    notify();
  }
  return { type: "state", state: snapshot() };
}

chrome.runtime.onMessage.addListener((value: unknown, sender, respond) => {
  if (!fromPopup(sender)) return false;
  const request = parsePopupRequest(value);
  if (!request) {
    respond({ type: "error", code: "invalid-command" } satisfies PopupReply);
    return false;
  }
  const readOnly = request.type === "get-state" || request.type === "get-tab";
  const result = readOnly
    ? ready.then(() => execute(request))
    : operations.then(async () => { await ready; return execute(request); });
  if (!readOnly) operations = result.then(() => {}, () => {});
  void result.then(respond, () => respond({ type: "error", code: "command-failed" } satisfies PopupReply));
  return true;
});

console.info(`[DayTrace] Service worker loaded (version ${extensionVersion})`);
chrome.runtime.onInstalled.addListener(({ reason }) => {
  console.info(`[DayTrace] Extension installed or updated (${reason})`);
  tracker.refresh();
});
chrome.runtime.onStartup.addListener(() => {
  console.info("[DayTrace] Chrome profile started");
  tracker.refresh();
});

const ready = (async () => {
  try {
    const saved = await chrome.storage.local.get(PREFERENCES_KEY);
    preferences = readPreferences(saved[PREFERENCES_KEY]);
  } catch {
    preferences = { theme: "system", trackingEnabled: false };
    preferencesError = "read-failed";
    console.warn("[DayTrace] Preferences unavailable; tracking paused");
  }
  tracker.setEnabled(preferences.trackingEnabled);
  if (transport) void transport.start();
  else void chrome.alarms.clear(RECONNECT_ALARM).catch(() => console.warn("[DayTrace] Could not clear native retry alarm"));
  notify();
})();
