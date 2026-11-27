console.info(`[DayTrace] Service worker loaded (version ${chrome.runtime.getManifest().version})`);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  console.info(`[DayTrace] Extension installed or updated (${reason})`);
});

chrome.runtime.onStartup.addListener(() => {
  console.info("[DayTrace] Chrome profile started");
});
