import { getActiveTabInfo } from "./active-tab.js";

console.info(`[DayTrace] Service worker loaded (version ${chrome.runtime.getManifest().version})`);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  console.info(`[DayTrace] Extension installed or updated (${reason})`);
});

chrome.runtime.onStartup.addListener(() => {
  console.info("[DayTrace] Chrome profile started");
});
chrome.action.onClicked.addListener(async () => {
  const result = await getActiveTabInfo();
  if (result.status === "available") {
    console.info("[DayTrace] Active tab information:", result.tab);
  } else if (result.reason === "api-error") {
    console.warn("[DayTrace] Active tab unavailable: api-error");
  } else {
    console.info(`[DayTrace] Active tab unavailable: ${result.reason}`);
  }
});
