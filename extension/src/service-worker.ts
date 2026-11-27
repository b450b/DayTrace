import { getActiveTabInfo } from "./active-tab.js";
import { createActivityTracker, type ActivityEvent } from "./activity-tracker.js";
import { registerBrowserEvents } from "./browser-events.js";
import { nativeHostMode, nativeHostName } from "./native-host-config.js";
import { createNativeTransport, RECONNECT_ALARM } from "./native-messaging.js";

let verbose = false;

function publishActivityEvent(event: ActivityEvent): void {
  transport?.publish(event);
  const { type, state } = event;
  const summary = state.status === "active" ? "active" : `${state.status}: ${state.reason}`;
  const log = state.status === "unknown" ? console.warn : console.info;
  if (verbose) log(`[DayTrace] ${type} (${summary})`, event);
  else log(`[DayTrace] ${type} (${summary})`);
}

const tracker = createActivityTracker(getActiveTabInfo, publishActivityEvent);
const transport = nativeHostName === null ? undefined : createNativeTransport({
  hostName: nativeHostName,
  hostMode: nativeHostMode,
  requestSync: tracker.sync,
  runtime: chrome.runtime,
  alarms: chrome.alarms,
  storage: chrome.storage.session,
});
registerBrowserEvents(tracker);
chrome.alarms.onAlarm.addListener(({ name }) => transport?.onRetryAlarm(name));

console.info(`[DayTrace] Service worker loaded (version ${chrome.runtime.getManifest().version})`);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  console.info(`[DayTrace] Extension installed or updated (${reason})`);
  tracker.refresh();
});

chrome.runtime.onStartup.addListener(() => {
  console.info("[DayTrace] Chrome profile started");
  tracker.refresh();
});

chrome.action.onClicked.addListener(() => {
  verbose = !verbose;
  console.info(`[DayTrace] Detailed diagnostics ${verbose ? "enabled" : "disabled"}`);
  if (verbose) tracker.sync();
});

tracker.sync();
if (transport) void transport.start();
else void chrome.alarms.clear(RECONNECT_ALARM).catch(() => console.warn("[DayTrace] Could not clear native retry alarm"));
