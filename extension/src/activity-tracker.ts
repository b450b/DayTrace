import { unavailable, type ActiveTabResult, type TabInfo, type UnavailableReason } from "./context.js";

export type BrowserActivityState =
  | { status: "active"; tab: TabInfo }
  | { status: "inactive"; reason: "browser-unfocused" | "no-browser-window" }
  | { status: "unavailable"; reason: Exclude<UnavailableReason, "api-error" | "no-focused-window" | "no-browser-window"> }
  | { status: "unknown"; reason: "initializing" | "api-error" };

type ActivityEventType =
  | "activity_started"
  | "activity_changed"
  | "metadata_updated"
  | "activity_stopped"
  | "state_unavailable"
  | "state_sync";

export interface ActivityEvent {
  type: ActivityEventType;
  occurredAtUtc: string;
  state: BrowserActivityState;
}

function sameTabContext(previous: TabInfo, next: TabInfo): boolean {
  return previous.tabId === next.tabId && previous.windowId === next.windowId && previous.domain === next.domain;
}

function toState(result: ActiveTabResult, previous: BrowserActivityState): BrowserActivityState {
  if (result.status === "available") {
    const { tab } = result;
    if (result.titlePending && previous.status === "active" && sameTabContext(previous.tab, tab)) {
      return { status: "active", tab: { ...tab, title: previous.tab.title } };
    }
    return { status: "active", tab };
  }
  switch (result.reason) {
    case "no-focused-window": return { status: "inactive", reason: "browser-unfocused" };
    case "no-browser-window": return { status: "inactive", reason: "no-browser-window" };
    case "api-error": return { status: "unknown", reason: "api-error" };
    default: return { status: "unavailable", reason: result.reason };
  }
}

function transition(previous: BrowserActivityState, next: BrowserActivityState): ActivityEventType | null {
  if (next.status === "active") {
    if (previous.status === "unknown") return "state_sync";
    if (previous.status !== "active") return "activity_started";
    if (!sameTabContext(previous.tab, next.tab)) return "activity_changed";
    return previous.tab.title === next.tab.title ? null : "metadata_updated";
  }
  if (previous.status !== "active" && previous.status === next.status &&
      (next.status === "inactive" || previous.reason === next.reason)) return null;
  if (previous.status === "unknown" && next.status !== "unknown") return "state_sync";
  return next.status === "inactive" ? "activity_stopped" : "state_unavailable";
}

export function createActivityTracker(
  read: () => Promise<ActiveTabResult>,
  publish: (event: ActivityEvent) => void,
  now = () => new Date().toISOString(),
) {
  let state: BrowserActivityState = { status: "unknown", reason: "initializing" };
  let needsSync = true;
  let revision = 0;
  let inFlight = 0;
  let pending = false;

  function apply(next: BrowserActivityState): void {
    const type = needsSync ? "state_sync" : transition(state, next);
    needsSync = false;
    state = next;
    if (type === null) return;
    publish({ type, state, occurredAtUtc: state.status === "active" ? state.tab.occurredAtUtc : now() });
  }

  async function readLatest(request: number): Promise<void> {
    try {
      let result: ActiveTabResult;
      try {
        result = await read();
      } catch {
        result = unavailable("api-error");
      }
      if (request === revision) apply(toState(result, state));
    } finally {
      inFlight--;
      pump();
    }
  }

  function pump(): void {
    // shortcut: keep two reads and one pending refresh; intermediate snapshots may coalesce.
    if (!pending || inFlight >= 2) return;
    pending = false;
    inFlight++;
    void readLatest(revision).catch(() => console.warn("[DayTrace] Activity publisher failed"));
  }

  function refresh(): void {
    revision++;
    pending = true;
    pump();
  }

  function loseFocus(): void {
    revision++;
    pending = false;
    apply({ status: "inactive", reason: "browser-unfocused" });
  }

  function sync(): void {
    needsSync = true;
    refresh();
  }

  return { refresh, loseFocus, sync };
}
