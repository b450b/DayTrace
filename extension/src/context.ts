export interface TabInfo {
  tabId: number;
  windowId: number;
  title: string | null;
  domain: string;
  occurredAtUtc: string;
}

export type UnavailableReason =
  | "no-focused-window"
  | "no-browser-window"
  | "unsupported-window"
  | "missing-window-id"
  | "no-active-tab"
  | "missing-tab-id"
  | "tab-changed"
  | "missing-url"
  | "navigation-pending"
  | "unsupported-url"
  | "incognito"
  | "api-error";

type Unavailable = { status: "unavailable"; reason: UnavailableReason };

export type ActiveTabResult = { status: "available"; tab: TabInfo; titlePending?: true } | Unavailable;

export function unavailable(reason: UnavailableReason): Unavailable {
  return { status: "unavailable", reason };
}

export function isChromeId(id: number | undefined): id is number {
  return id !== undefined && Number.isSafeInteger(id) && id >= 0;
}

export function extractDomain(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

type TabMetadata = Pick<chrome.tabs.Tab, "id" | "incognito" | "title" | "url"> & {
  windowId?: number;
};

export function normalizeTab(tab: TabMetadata, observedAt: Date): ActiveTabResult {
  if (tab.incognito) return unavailable("incognito");
  if (!isChromeId(tab.id)) return unavailable("missing-tab-id");
  if (!isChromeId(tab.windowId)) return unavailable("missing-window-id");
  if (!tab.url?.trim()) return unavailable("missing-url");

  const domain = extractDomain(tab.url);
  if (domain === null) return unavailable("unsupported-url");
  const title = tab.title?.trim();

  return {
    status: "available",
    tab: {
      tabId: tab.id,
      windowId: tab.windowId,
      // Chrome or the page can use the full URL as part of its title.
      title: title && !title.includes(tab.url) ? title : null,
      domain,
      occurredAtUtc: observedAt.toISOString(),
    },
  };
}
