import type { ActivityEvent } from "./activity-tracker.js";
import { extractDomain } from "./context.js";

export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_TITLE_LENGTH = 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const OUTBOUND_URL = /(?:[a-z][a-z\d+.-]*:\/\/|\b(?:https?|about|blob|data|file|javascript|mailto|view-source):)/iu;
const VERSION = /^\d+(?:\.\d+){0,3}$/u;

type JsonObject = Record<string, unknown>;
type EventType = ActivityEvent["type"];
type BrowserState = "focused" | "unfocused" | "unavailable";

interface Envelope {
  protocolVersion: typeof PROTOCOL_VERSION;
  messageId: string;
}

export interface Hello extends Envelope {
  type: "hello";
  sessionId: string;
  extensionVersion: string;
}

export interface BrowserContext extends Envelope {
  type: "browser.context";
  sessionId: string;
  sequence: number;
  eventType: EventType;
  occurredAtUtc: string;
  browserState: BrowserState;
  tabId: number | null;
  windowId: number | null;
  title: string | null;
  domain: string | null;
  continuity: "continuous" | "resync";
}

const ERROR_CODES = ["unsupported_version", "invalid_message", "unexpected_message",
  "invalid_json", "invalid_utf8", "invalid_sequence", "desktop_unavailable"] as const;
export type ErrorCode = typeof ERROR_CODES[number];
export type HostMode = "development" | "production";

export type HostResponse =
  | { protocolVersion: number; type: "hello_ack"; replyTo: string; hostVersion: string; mode: HostMode }
  | { protocolVersion: number; type: "ack"; replyTo: string; status: "accepted" }
  | { protocolVersion: number; type: "error"; replyTo: string | null; code: ErrorCode; retryable: boolean };

const encoder = new TextEncoder();

export function fitsMessage(value: object): boolean {
  return encoder.encode(JSON.stringify(value)).length <= MAX_MESSAGE_BYTES;
}

export function asObject(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : undefined;
}

function hasFields(value: JsonObject, ...keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function isMessageId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && UUID.test(value);
}

export function isProtocolVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isVersion(value: unknown): value is string {
  return typeof value === "string" && value.length <= 32 && VERSION.test(value) && value.trim() === value;
}

function isUtc(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) return false;
  if (value.startsWith("0000-")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function isId(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isHostname(value: unknown): value is string {
  return typeof value === "string" && value.length <= 253 &&
    !/[\s/\\?#@%]/u.test(value) && extractDomain(`https://${value}/`) === value;
}

function containsUrl(value: string): boolean {
  return OUTBOUND_URL.test(value.replace(/[\t\r\n]/gu, ""));
}

function isTitle(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TITLE_LENGTH * 2 &&
    [...value].length <= MAX_TITLE_LENGTH && value.trim() !== "" &&
    !containsUrl(value) && !/\p{Surrogate}/u.test(value);
}

export function isHello(raw: unknown): raw is Hello {
  const value = asObject(raw);
  return value !== undefined && hasFields(value, "protocolVersion", "type", "messageId", "sessionId", "extensionVersion") &&
    value.protocolVersion === PROTOCOL_VERSION && value.type === "hello" &&
    isMessageId(value.messageId) && isMessageId(value.sessionId) && isVersion(value.extensionVersion);
}

export function isBrowserContext(raw: unknown): raw is BrowserContext {
  const value = asObject(raw);
  if (!value || !hasFields(value, "protocolVersion", "type", "messageId", "sessionId", "sequence", "eventType",
    "occurredAtUtc", "browserState", "tabId", "windowId", "title", "domain", "continuity") ||
    value.protocolVersion !== PROTOCOL_VERSION || value.type !== "browser.context" ||
    !isMessageId(value.messageId) || !isMessageId(value.sessionId) ||
    !isProtocolVersion(value.sequence) || !isUtc(value.occurredAtUtc)) return false;

  const { eventType, browserState, tabId, windowId, title, domain, continuity } = value;
  if (continuity !== (eventType === "state_sync" ? "resync" : "continuous")) return false;
  switch (eventType) {
    case "activity_started":
    case "activity_changed":
    case "metadata_updated":
      if (browserState !== "focused") return false;
      break;
    case "activity_stopped":
      if (browserState !== "unfocused") return false;
      break;
    case "state_unavailable":
      if (browserState !== "unavailable") return false;
      break;
    case "state_sync":
      break;
    default:
      return false;
  }

  if (browserState === "focused") {
    return isId(tabId) && isId(windowId) && (title === null || isTitle(title)) &&
      (domain === null ? title === null : isHostname(domain));
  }
  return (browserState === "unfocused" || browserState === "unavailable") &&
    tabId === null && windowId === null && title === null && domain === null;
}

export function parseHostResponse(value: unknown): HostResponse | undefined {
  const message = asObject(value);
  if (!message || !isProtocolVersion(message.protocolVersion)) return;
  const { protocolVersion, type, replyTo, code, retryable, hostVersion, mode, status } = message;
  if (type === "error" && hasFields(message, "protocolVersion", "type", "replyTo", "code", "retryable") &&
    (replyTo === null || isMessageId(replyTo)) && typeof retryable === "boolean") {
    const errorCode = ERROR_CODES.find(candidate => candidate === code);
    if (errorCode) return { protocolVersion, type, replyTo, code: errorCode, retryable };
  }
  if (!isMessageId(replyTo)) return;
  if (type === "hello_ack" && hasFields(message, "protocolVersion", "type", "replyTo", "hostVersion", "mode") &&
    isVersion(hostVersion) && (mode === "development" || mode === "production")) {
    return { protocolVersion, type, replyTo, hostVersion, mode };
  }
  if (type === "ack" && hasFields(message, "protocolVersion", "type", "replyTo", "status") && status === "accepted") {
    return { protocolVersion, type, replyTo, status };
  }
}

export function createBrowserContext(
  event: ActivityEvent, sessionId: string, sequence: number, messageId: string,
): BrowserContext {
  const { state, type: eventType, occurredAtUtc } = event;
  const tab = state.status === "active" ? state.tab : undefined;
  const domain = isHostname(tab?.domain) ? tab.domain : null;
  const cleanTitle = typeof tab?.title === "string" ? tab.title.replace(/\p{Surrogate}/gu, "").trim() : "";
  const title = domain && cleanTitle && !containsUrl(cleanTitle)
    ? [...cleanTitle.slice(0, MAX_TITLE_LENGTH * 2)].slice(0, MAX_TITLE_LENGTH).join("").trimEnd() : null;
  return {
    protocolVersion: PROTOCOL_VERSION, type: "browser.context", messageId, sessionId, sequence, eventType,
    occurredAtUtc,
    browserState: state.status === "active" ? "focused" : state.status === "inactive" ? "unfocused" : "unavailable",
    tabId: tab?.tabId ?? null, windowId: tab?.windowId ?? null, title: title || null, domain,
    continuity: eventType === "state_sync" ? "resync" : "continuous",
  };
}
