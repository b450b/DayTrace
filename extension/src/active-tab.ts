import { extractDomain, isChromeId, normalizeTab, unavailable, type ActiveTabResult } from "./context.js";

type TabApi = {
  windows: Pick<typeof chrome.windows, "getLastFocused" | "get" | "getAll">;
  tabs: Pick<typeof chrome.tabs, "query" | "get">;
};

function checkWindow(window: chrome.windows.Window | undefined, requireFocus: boolean) {
  if (!window || window.state === "minimized" || (requireFocus && !window.focused)) {
    return unavailable("no-focused-window");
  }
  if (window.incognito) return unavailable("incognito");
  if (window.type !== "normal") return unavailable("unsupported-window");
  return null;
}

async function readWindowTab(
  window: chrome.windows.Window | undefined, api: TabApi, requireFocus: boolean, signal?: AbortSignal,
): Promise<ActiveTabResult> {
  const windowIssue = checkWindow(window, requireFocus);
  if (windowIssue) return windowIssue;
  const windowId = window?.id;
  if (!isChromeId(windowId)) return unavailable("missing-window-id");

  signal?.throwIfAborted();
  const tabs = await api.tabs.query({ active: true, windowId });
  const [tab] = tabs;
  if (tabs.length !== 1 || !tab?.active) return unavailable("no-active-tab");
  if (tab.incognito) return unavailable("incognito");
  if (!isChromeId(tab.id)) return unavailable("missing-tab-id");
  if (!isChromeId(tab.windowId)) return unavailable("missing-window-id");
  if (tab.windowId !== windowId) return unavailable("tab-changed");

  signal?.throwIfAborted();
  const currentTab = await api.tabs.get(tab.id);
  signal?.throwIfAborted();
  const observedAt = new Date();
  const currentWindow = await api.windows.get(windowId);
  signal?.throwIfAborted();
  const currentWindowIssue = checkWindow(currentWindow, requireFocus);
  if (currentWindowIssue) return currentWindowIssue;
  if (currentWindow.id !== windowId) return unavailable("no-focused-window");
  if (!currentTab.active || currentTab.id !== tab.id || currentTab.windowId !== windowId) {
    return unavailable("tab-changed");
  }
  if (currentTab.incognito) return unavailable("incognito");
  if (currentTab.pendingUrl && extractDomain(currentTab.pendingUrl) !== extractDomain(currentTab.url)) {
    return unavailable("navigation-pending");
  }
  const result = normalizeTab(currentTab, observedAt);
  if (result.status === "available" && currentTab.status === "loading") {
    return { status: "available", tab: { ...result.tab, title: null }, titlePending: true };
  }
  return result;
}

export async function getActiveTabInfo(api: TabApi = chrome, signal?: AbortSignal): Promise<ActiveTabResult> {
  try {
    signal?.throwIfAborted();
    const window = await api.windows.getLastFocused().catch(async (error: unknown) => {
      signal?.throwIfAborted();
      if ((await api.windows.getAll()).length === 0) return null;
      throw error;
    });
    if (window === null) return unavailable("no-browser-window");
    return await readWindowTab(window, api, true, signal);
  } catch {
    return unavailable("api-error");
  }
}

export async function getSelectedTabInfo(windowId: number, api: TabApi = chrome, signal?: AbortSignal): Promise<ActiveTabResult> {
  try {
    signal?.throwIfAborted();
    const window = await api.windows.get(windowId);
    if (window.id !== windowId) return unavailable("no-browser-window");
    return await readWindowTab(window, api, false, signal);
  } catch {
    return unavailable("api-error");
  }
}
