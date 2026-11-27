import { isChromeId, normalizeTab, unavailable, type ActiveTabResult } from "./context.js";

type TabApi = {
  windows: Pick<typeof chrome.windows, "getLastFocused" | "get">;
  tabs: Pick<typeof chrome.tabs, "query" | "get">;
};

function checkWindow(window: chrome.windows.Window | undefined) {
  if (!window?.focused || window.state === "minimized") return unavailable("no-focused-window");
  if (window.incognito) return unavailable("incognito");
  if (window.type !== "normal") return unavailable("unsupported-window");
  return null;
}

export async function getActiveTabInfo(api: TabApi = chrome): Promise<ActiveTabResult> {
  try {
    const window = await api.windows.getLastFocused();
    const windowIssue = checkWindow(window);
    if (windowIssue) return windowIssue;
    const windowId = window.id;
    if (!isChromeId(windowId)) return unavailable("missing-window-id");

    const [tab] = await api.tabs.query({ active: true, windowId });
    if (!tab?.active) return unavailable("no-active-tab");
    if (tab.incognito) return unavailable("incognito");
    if (!isChromeId(tab.id)) return unavailable("missing-tab-id");
    if (!isChromeId(tab.windowId)) return unavailable("missing-window-id");
    if (tab.windowId !== windowId) return unavailable("tab-changed");

    // shortcut: Chrome reads are separate; reconcile later changes with phase 4 events.
    const currentTab = await api.tabs.get(tab.id);
    const observedAt = new Date();
    const currentWindow = await api.windows.get(windowId);
    const currentWindowIssue = checkWindow(currentWindow);
    if (currentWindowIssue) return currentWindowIssue;
    if (currentWindow.id !== windowId) return unavailable("no-focused-window");
    if (!currentTab.active || currentTab.id !== tab.id || currentTab.windowId !== windowId) {
      return unavailable("tab-changed");
    }
    return normalizeTab(currentTab, observedAt);
  } catch {
    return unavailable("api-error");
  }
}
