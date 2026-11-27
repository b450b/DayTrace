import type { createActivityTracker } from "./activity-tracker.js";

type ActivityTracker = ReturnType<typeof createActivityTracker>;

export function registerBrowserEvents(
  { refresh, loseFocus, isEnabled }: Pick<ActivityTracker, "refresh" | "loseFocus" | "isEnabled">,
  { tabs, windows }: Pick<typeof chrome, "tabs" | "windows"> = chrome,
): void {
  tabs.onActivated.addListener(refresh);
  tabs.onUpdated.addListener((_tabId, changes, tab) => {
    if (!isEnabled() || !tab.active || tab.incognito) return;
    if (changes.url !== undefined || changes.title !== undefined || changes.status !== undefined) refresh();
  });
  tabs.onCreated.addListener(tab => {
    if (isEnabled() && tab.active && !tab.incognito) refresh();
  });
  tabs.onRemoved.addListener(refresh);
  tabs.onAttached.addListener(refresh);
  tabs.onDetached.addListener(refresh);
  tabs.onReplaced.addListener(refresh);

  windows.onFocusChanged.addListener(windowId => {
    if (windowId === windows.WINDOW_ID_NONE) loseFocus();
    else refresh();
  });
  windows.onRemoved.addListener(refresh);
  windows.onCreated.addListener(refresh);
}
