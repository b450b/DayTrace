import type { BrowserActivityState } from "./activity-tracker.js";
import { isChromeId, type ActiveTabResult, type TabInfo, type UnavailableReason } from "./context.js";
import type { ConnectionError, ConnectionSnapshot, ConnectionState } from "./native-messaging.js";
import { asObject, type HostMode } from "./native-protocol.js";
import { isTheme, type ThemePreference, type UserPreferences } from "./user-preferences.js";

export const POPUP_PATH = "popup.html";
export const POPUP_CHANNEL = "daytrace-popup";

export type PopupRequest =
  | { type: "get-state" }
  | { type: "get-tab"; windowId: number }
  | { type: "reconnect" }
  | { type: "set-tracking"; enabled: boolean }
  | { type: "set-diagnostics"; enabled: boolean }
  | { type: "set-theme"; theme: ThemePreference };

export interface PopupState {
  revision: number;
  tabRevision: number;
  preferences: UserPreferences | null;
  preferencesError: "read-failed" | "pause-not-saved" | null;
  activity: BrowserActivityState;
  connection: ConnectionSnapshot;
  buildMode: HostMode | null;
  extensionVersion: string;
  diagnosticsEnabled: boolean;
}

export type PopupReply =
  | { type: "state"; state: PopupState }
  | { type: "tab"; tabRevision: number; result: ActiveTabResult | null }
  | { type: "error"; code: "invalid-command" | "save-failed" | "command-failed" };

export function parsePopupRequest(value: unknown): PopupRequest | undefined {
  const request = asObject(value);
  if (!request) return;
  const length = Object.keys(request).length;
  switch (request.type) {
    case "get-state":
    case "reconnect":
      if (length === 1) return { type: request.type };
      break;
    case "get-tab":
      if (length === 2 && typeof request.windowId === "number" && isChromeId(request.windowId)) {
        return { type: request.type, windowId: request.windowId };
      }
      break;
    case "set-tracking":
    case "set-diagnostics":
      if (length === 2 && typeof request.enabled === "boolean") return { type: request.type, enabled: request.enabled };
      break;
    case "set-theme":
      if (length === 2 && isTheme(request.theme)) return { type: request.type, theme: request.theme };
  }
}

function isMode(value: unknown): boolean {
  return value === null || value === "development" || value === "production";
}

const UNAVAILABLE_TAB_REASONS: readonly UnavailableReason[] = [
  "unsupported-window", "missing-window-id", "no-active-tab", "missing-tab-id",
  "tab-changed", "missing-url", "navigation-pending", "unsupported-url", "incognito",
];

function isTab(value: unknown): value is TabInfo {
  const tab = asObject(value);
  return !!tab && (tab.title === null || typeof tab.title === "string") &&
    typeof tab.domain === "string" && typeof tab.occurredAtUtc === "string" &&
    typeof tab.tabId === "number" && isChromeId(tab.tabId) &&
    typeof tab.windowId === "number" && isChromeId(tab.windowId);
}

function isTabResult(value: unknown): value is ActiveTabResult {
  const result = asObject(value);
  if (result?.status === "available") {
    return isTab(result.tab) && (result.titlePending === undefined || result.titlePending === true);
  }
  return result?.status === "unavailable" && (result.reason === "api-error" ||
    result.reason === "no-focused-window" || result.reason === "no-browser-window" ||
    UNAVAILABLE_TAB_REASONS.some(reason => reason === result.reason));
}

function isActivity(value: unknown): boolean {
  const activity = asObject(value);
  if (!activity) return false;
  switch (activity.status) {
    case "active":
      return isTab(activity.tab);
    case "inactive":
      return activity.reason === "no-browser-window" || activity.reason === "browser-unfocused" ||
        activity.reason === "tracking-paused";
    case "unknown":
      return activity.reason === "initializing" || activity.reason === "api-error";
    case "unavailable":
      return UNAVAILABLE_TAB_REASONS.some(reason => reason === activity.reason);
    default:
      return false;
  }
}

const CONNECTION_STATES: readonly ConnectionState[] = [
  "disabled", "disconnected", "connecting", "handshaking", "synchronizing", "connected", "waiting", "blocked",
];
const CONNECTION_ERRORS: readonly ConnectionError[] = [
  "host-not-found", "host-forbidden", "host-start-failed", "host-disconnected", "desktop-unavailable",
  "incompatible-version", "wrong-host-mode", "timeout", "communication-error",
];

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPopupState(value: unknown): value is PopupState {
  const state = asObject(value);
  if (!state) return false;
  const prefs = asObject(state.preferences);
  const connection = asObject(state.connection);
  return isRevision(state.revision) && isRevision(state.tabRevision) &&
    (state.preferences === null || (isTheme(prefs?.theme) && typeof prefs?.trackingEnabled === "boolean")) &&
    (state.preferencesError === null || state.preferencesError === "read-failed" || state.preferencesError === "pause-not-saved") &&
    isActivity(state.activity) && !!connection && CONNECTION_STATES.some(item => item === connection.state) &&
    (connection.error === null || CONNECTION_ERRORS.some(item => item === connection.error)) &&
    isMode(connection.hostMode) && isMode(state.buildMode) &&
    typeof state.extensionVersion === "string" && typeof state.diagnosticsEnabled === "boolean";
}

export function parsePopupReply(value: unknown): PopupReply | undefined {
  const reply = asObject(value);
  if (reply?.type === "state" && isPopupState(reply.state)) return { type: "state", state: reply.state };
  if (reply?.type === "tab" && isRevision(reply.tabRevision) && (reply.result === null || isTabResult(reply.result))) {
    return { type: "tab", tabRevision: reply.tabRevision, result: reply.result };
  }
  if (reply?.type === "error" && (reply.code === "invalid-command" ||
    reply.code === "save-failed" || reply.code === "command-failed")) return { type: "error", code: reply.code };
}
