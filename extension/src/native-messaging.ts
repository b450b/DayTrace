import type { ActivityEvent } from "./activity-tracker.js";
import {
  PROTOCOL_VERSION, asObject, createBrowserContext, fitsMessage, isBrowserContext, isHello,
  isProtocolVersion, parseHostResponse, type BrowserContext, type Hello, type HostMode,
} from "./native-protocol.js";

export const RECONNECT_ALARM = "daytrace-native-reconnect";
const RECOVERY_KEY = "daytraceNativeRecovery";
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 300_000;
const MAX_RETRIES = 6;
const RESPONSE_TIMEOUT_MS = 5_000;
const MAX_QUEUED_EVENTS = 16;

type ConnectionState = "disabled" | "disconnected" | "handshaking" | "synchronizing" |
  "connected" | "waiting" | "blocked";

interface Recovery {
  attempts: number;
  delay: number;
  retryAt: number | null;
}

interface Connection {
  port: chrome.runtime.Port;
  pending?: Hello | BrowserContext;
  timer?: ReturnType<typeof setTimeout>;
}

interface Options {
  hostName: string;
  hostMode: HostMode | null;
  requestSync: () => void;
  runtime: Pick<typeof chrome.runtime, "connectNative" | "getManifest" | "lastError">;
  alarms: Pick<typeof chrome.alarms, "get" | "create" | "clear">;
  storage: Pick<typeof chrome.storage.session, "get" | "set">;
}

function classifyDisconnect(message: string | undefined): { reason: string; minimumDelay?: number; blocked?: boolean } {
  const error = message?.toLowerCase() ?? "";
  if (error.includes("not found")) return { reason: "Native host not found", minimumDelay: 120_000 };
  if (error.includes("forbidden") || error.includes("invalid native messaging host name")) {
    return { reason: "Native host configuration or access denied", blocked: true };
  }
  if (error.includes("failed to start")) return { reason: "Failed to start native host", minimumDelay: 120_000 };
  if (error.includes("communicating")) return { reason: "Native host communication error" };
  return { reason: "Native host disconnected" };
}

export function createNativeTransport({ hostName, hostMode, requestSync, runtime, alarms, storage }: Options) {
  const sessionId = crypto.randomUUID();
  let sequence = 0;
  let state: ConnectionState = "disabled";
  let connection: Connection | undefined;
  let lifecycle = 0;
  let attempts = 0;
  let delay = FIRST_DELAY_MS;
  let retryAt = 0;
  let operations = Promise.resolve();
  let wasReady = false;
  const queue: ActivityEvent[] = [];
  let needsResync = false;

  function run(operation: () => Promise<void>): Promise<void> {
    operations = operations.then(operation).catch(() => {
      console.warn("[DayTrace] Native retry storage or alarm operation failed");
    });
    return operations;
  }

  function save(recovery: Recovery | null): Promise<void> {
    return run(async () => {
      try {
        await storage.set({ [RECOVERY_KEY]: recovery });
      } finally {
        if (recovery?.retryAt != null) await alarms.create(RECONNECT_ALARM, { when: recovery.retryAt });
        else await alarms.clear(RECONNECT_ALARM);
      }
    });
  }

  function clearTimer(current: Connection): void {
    clearTimeout(current.timer);
    current.timer = undefined;
  }

  function close(current: Connection, alreadyDisconnected = false): void {
    connection = undefined;
    clearTimer(current);
    current.pending = undefined;
    queue.length = 0;
    needsResync = false;
    if (!alreadyDisconnected) current.port.disconnect();
  }

  function fail(reason: string, { minimumDelay = 0, blocked = false } = {}): void {
    console.warn(`[DayTrace] ${reason}`);
    if (blocked || attempts >= MAX_RETRIES) {
      state = "blocked";
      void save({ attempts, delay, retryAt: null });
      console.warn("[DayTrace] Native reconnect paused; reload the extension to try again");
      return;
    }
    attempts++;
    const wait = Math.max(delay, minimumDelay);
    delay = Math.min(wait * 2, MAX_DELAY_MS);
    retryAt = Date.now() + wait;
    state = "waiting";
    void save({ attempts, delay, retryAt });
    console.info(`[DayTrace] Reconnect scheduled in ${wait / 1_000}s (${attempts}/${MAX_RETRIES})`);
  }

  function failConnection(current: Connection, reason: string, blocked = false): void {
    if (connection !== current) return;
    close(current);
    fail(reason, { blocked });
  }

  function waitFor(current: Connection, reason: string): void {
    clearTimer(current);
    const timer = setTimeout(() => {
      if (current.timer === timer) failConnection(current, reason);
    }, RESPONSE_TIMEOUT_MS);
    current.timer = timer;
  }

  function post(current: Connection, message: Hello | BrowserContext): void {
    const valid = message.type === "hello" ? isHello(message) : isBrowserContext(message);
    if (!valid || !fitsMessage(message)) {
      failConnection(current, "Invalid outgoing native message", true);
      return;
    }
    current.pending = message;
    waitFor(current, message.type === "hello" ? "Native handshake timeout" : "Native ACK timeout");
    try {
      current.port.postMessage(message);
    } catch {
      failConnection(current, "Could not send native message");
    }
  }

  function sync(current: Connection): void {
    state = "synchronizing";
    waitFor(current, "Native state synchronization timeout");
    try {
      requestSync();
    } catch {
      failConnection(current, "Could not request browser state synchronization");
    }
  }

  function send(current: Connection, event: ActivityEvent): void {
    post(current, createBrowserContext(event, sessionId, ++sequence, crypto.randomUUID()));
  }

  function receive(current: Connection, raw: unknown): void {
    const pending = current.pending;
    if (connection !== current || !pending) return;
    const message = asObject(raw);
    if (message?.replyTo === pending.messageId && isProtocolVersion(message.protocolVersion) &&
        message.protocolVersion !== PROTOCOL_VERSION) {
      failConnection(current, "Incompatible native protocol version", true);
      return;
    }
    const response = parseHostResponse(raw);
    if (!response) {
      failConnection(current, "Invalid native host response");
      return;
    }
    if (response.replyTo !== pending.messageId) return;
    if (response.type === "error") {
      const incompatible = response.code === "unsupported_version";
      if (incompatible) failConnection(current, "Incompatible native protocol version", true);
      else if (response.code === "desktop_unavailable") {
        failConnection(current, "DayTrace desktop unavailable (desktop_unavailable)", !response.retryable);
      } else failConnection(current, `Native host rejected message (${response.code})`, !response.retryable);
      return;
    }
    if (response.type !== (pending.type === "hello" ? "hello_ack" : "ack")) {
      failConnection(current, "Unexpected native host response");
      return;
    }
    if (response.type === "hello_ack" && hostMode && response.mode !== hostMode) {
      failConnection(current, `Unexpected native host mode (expected ${hostMode}, received ${response.mode})`, true);
      return;
    }
    current.pending = undefined;
    clearTimer(current);
    if (pending.type === "hello") {
      delay = FIRST_DELAY_MS;
      console.info("[DayTrace] Handshake completed");
      sync(current);
      return;
    }

    if (pending.eventType === "state_sync") console.info("[DayTrace] State synchronized");
    else console.debug(`[DayTrace] Activity event acknowledged (${pending.eventType})`);
    if (state === "synchronizing") {
      state = "connected";
      if (attempts > 0) void save(null);
      attempts = 0;
      if (wasReady) console.info("[DayTrace] Connection restored");
      wasReady = true;
    }
    if (needsResync) {
      needsResync = false;
      sync(current);
      return;
    }
    const next = queue.shift();
    if (next) send(current, next);
  }

  function connect(): void {
    console.info("[DayTrace] Connecting to native host");
    let port: chrome.runtime.Port;
    try {
      port = runtime.connectNative(hostName);
    } catch {
      fail("Could not create native port");
      return;
    }
    const current: Connection = { port };
    connection = current;
    state = "handshaking";
    port.onMessage.addListener(raw => receive(current, raw));
    port.onDisconnect.addListener(() => {
      const error = runtime.lastError?.message;
      if (connection !== current) return;
      close(current, true);
      const failure = classifyDisconnect(error);
      fail(failure.reason, failure);
    });
    console.info("[DayTrace] Native port created");
    post(current, {
      protocolVersion: PROTOCOL_VERSION, type: "hello", messageId: crypto.randomUUID(),
      sessionId, extensionVersion: runtime.getManifest().version,
    });
  }

  function onRetryAlarm(name: string): void {
    if (name === RECONNECT_ALARM && state === "waiting" && Date.now() >= retryAt) connect();
  }

  function start(): Promise<void> {
    if (state !== "disabled") return operations;
    state = "disconnected";
    const generation = ++lifecycle;
    return run(async () => {
      let recovery: Recovery | null = null;
      let alarm: chrome.alarms.Alarm | undefined;
      try {
        const saved = await storage.get(RECOVERY_KEY);
        recovery = (saved[RECOVERY_KEY] as Recovery | null | undefined) ?? null;
        alarm = await alarms.get(RECONNECT_ALARM);
      } catch {
        console.warn("[DayTrace] Could not read native retry state");
      }
      if (generation !== lifecycle) return;
      if (recovery) {
        attempts = recovery.attempts;
        delay = recovery.delay;
        if (recovery.retryAt === null) {
          state = "blocked";
          if (alarm) await alarms.clear(RECONNECT_ALARM);
          return;
        }
        if (recovery.retryAt > Date.now()) {
          retryAt = recovery.retryAt;
          state = "waiting";
          if (alarm?.scheduledTime !== retryAt) await alarms.create(RECONNECT_ALARM, { when: retryAt });
          return;
        }
      }
      if (alarm) await alarms.clear(RECONNECT_ALARM);
      if (generation === lifecycle) connect();
    });
  }

  function stop(): Promise<void> {
    lifecycle++;
    state = "disabled";
    if (connection) close(connection);
    attempts = 0;
    delay = FIRST_DELAY_MS;
    return save(null);
  }

  function publish(event: ActivityEvent): void {
    const current = connection;
    if (!current || state === "handshaking") return;
    if (state === "synchronizing" && !current.pending && event.type !== "state_sync") return;
    if (!current.pending) {
      send(current, event);
      return;
    }
    if (needsResync) return;
    // shortcut: coalesce a full queue into a fresh snapshot; buffer durably only if history is required.
    if (queue.length === MAX_QUEUED_EVENTS) {
      queue.length = 0;
      needsResync = true;
      return;
    }
    queue.push(event);
  }

  return { start, stop, publish, onRetryAlarm };
}
