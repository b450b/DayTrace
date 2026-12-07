import type { ActivityEvent } from "./activity-tracker.js";
import {
  PROTOCOL_VERSION, asObject, createBrowserContext, fitsMessage, isBrowserContext, isHello,
  isProtocolVersion, parseHostResponse, type BrowserContext, type Hello, type HostMode,
} from "./native-protocol.js";

export const RECONNECT_ALARM = "daytrace-native-reconnect";
const RECOVERY_KEY = "daytraceNativeRecovery";
const FIRST_DELAY_MS = 30_000;
const RESTART_DELAY_MS = 1_000;
const MAX_DELAY_MS = 300_000;
const MAX_RETRIES = 6;
const RESPONSE_TIMEOUT_MS = 5_000;
const MAX_QUEUED_EVENTS = 16;

export type ConnectionState = "disabled" | "disconnected" | "connecting" | "handshaking" | "synchronizing" |
  "connected" | "waiting" | "blocked";
export type ConnectionError = "host-not-found" | "host-forbidden" | "host-start-failed" | "host-disconnected" |
  "desktop-unavailable" | "incompatible-version" | "wrong-host-mode" | "timeout" | "communication-error";

export interface ConnectionSnapshot {
  state: ConnectionState;
  error: ConnectionError | null;
  hostMode: HostMode | null;
}

interface Recovery {
  attempts: number;
  delay: number;
  retryAt: number | null;
  error?: ConnectionError;
}

interface Connection {
  port: chrome.runtime.Port;
  pending?: Hello | BrowserContext;
  timer?: ReturnType<typeof setTimeout>;
  mode?: HostMode;
}

interface Options {
  hostName: string;
  hostMode: HostMode | null;
  requestSync: () => void;
  runtime: Pick<typeof chrome.runtime, "connectNative" | "getManifest" | "lastError">;
  alarms: Pick<typeof chrome.alarms, "get" | "create" | "clear">;
  storage: Pick<typeof chrome.storage.session, "get" | "set">;
  onChange?: () => void;
}

function classifyDisconnect(message: string | undefined): {
  reason: string; code: ConnectionError; minimumDelay?: number; blocked?: boolean;
} {
  const error = message?.toLowerCase() ?? "";
  if (error.includes("not found")) return { reason: "Native host not found", code: "host-not-found", minimumDelay: 120_000 };
  if (error.includes("forbidden") || error.includes("invalid native messaging host name")) {
    return { reason: "Native host configuration or access denied", code: "host-forbidden", blocked: true };
  }
  if (error.includes("failed to start")) return { reason: "Failed to start native host", code: "host-start-failed", minimumDelay: 120_000 };
  if (error.includes("communicating")) return { reason: "Native host communication error", code: "communication-error" };
  return { reason: "Native host disconnected", code: "host-disconnected" };
}

export function createNativeTransport({ hostName, hostMode, requestSync, runtime, alarms, storage, onChange }: Options) {
  const sessionId = crypto.randomUUID();
  let sequence = 0;
  let state: ConnectionState = "disabled";
  let error: ConnectionError | null = null;
  let connection: Connection | undefined;
  let lifecycle = 0;
  let attempts = 0;
  let delay = FIRST_DELAY_MS;
  let retryAt = 0;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let operations = Promise.resolve();
  let wasReady = false;
  const queue: ActivityEvent[] = [];
  let needsResync = false;

  function update(next: ConnectionState, reason: ConnectionError | null = null): void {
    state = next;
    error = reason;
    onChange?.();
  }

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
        if (recovery?.retryAt != null) await armRetry(recovery.retryAt);
        else await alarms.clear(RECONNECT_ALARM);
      }
    });
  }

  async function armRetry(when: number): Promise<void> {
    try {
      await alarms.create(RECONNECT_ALARM, { when });
    } catch {
      if (state === "waiting" && retryAt === when) update("disconnected", "communication-error");
      console.warn("[DayTrace] Could not schedule native retry alarm");
    }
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

  function fail(reason: string, {
    minimumDelay = 0, blocked = false, code = "communication-error",
  }: { minimumDelay?: number; blocked?: boolean; code?: ConnectionError } = {}): void {
    console.warn(`[DayTrace] ${reason}`);
    const desktopUnavailable = hostMode === "production" && code === "desktop-unavailable";
    if (blocked || (!desktopUnavailable && attempts >= MAX_RETRIES)) {
      update("blocked", code);
      void save({ attempts, delay, retryAt: null, error: code });
      console.warn("[DayTrace] Native reconnect paused; request a new connection to try again");
      return;
    }
    attempts = Math.min(attempts + 1, MAX_RETRIES);
    const restarting = hostMode === "production" && wasReady && attempts === 1 &&
      (code === "host-disconnected" || desktopUnavailable);
    const wait = restarting ? RESTART_DELAY_MS : desktopUnavailable ? FIRST_DELAY_MS : Math.max(delay, minimumDelay);
    if (!restarting) delay = Math.min(wait * 2, MAX_DELAY_MS);
    retryAt = Date.now() + wait;
    update("waiting", code);
    void save({ attempts, delay, retryAt, error: code });
    if (restarting) scheduleRestart();
    console.info(`[DayTrace] Reconnect scheduled in ${wait / 1_000}s (${attempts}/${MAX_RETRIES})`);
  }

  function scheduleRestart(): void {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => onRetryAlarm(RECONNECT_ALARM), Math.max(0, retryAt - Date.now()));
  }

  function failConnection(current: Connection, reason: string, blocked = false,
    code?: ConnectionError): void {
    if (connection !== current) return;
    close(current);
    fail(reason, { blocked, code });
  }

  function waitFor(current: Connection, reason: string): void {
    clearTimer(current);
    const timer = setTimeout(() => {
      if (current.timer === timer) failConnection(current, reason, false, "timeout");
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
    // On Windows the registered Host waits for Desktop before replying to hello.
    // The port remains open so a newly started Desktop can connect immediately.
    if (message.type !== "hello" || hostMode !== "production")
      waitFor(current, message.type === "hello" ? "Native handshake timeout" : "Native ACK timeout");
    try {
      current.port.postMessage(message);
    } catch {
      failConnection(current, "Could not send native message");
    }
  }

  function sync(current: Connection): void {
    update("synchronizing");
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
      failConnection(current, "Incompatible native protocol version", true, "incompatible-version");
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
      if (incompatible) failConnection(current, "Incompatible native protocol version", true, "incompatible-version");
      else if (response.code === "desktop_unavailable") {
        failConnection(current, "DayTrace desktop unavailable (desktop_unavailable)", !response.retryable, "desktop-unavailable");
      } else failConnection(current, `Native host rejected message (${response.code})`, !response.retryable);
      return;
    }
    if (response.type !== (pending.type === "hello" ? "hello_ack" : "ack")) {
      failConnection(current, "Unexpected native host response");
      return;
    }
    if (response.type === "hello_ack" && hostMode && response.mode !== hostMode) {
      failConnection(current, `Unexpected native host mode (expected ${hostMode}, received ${response.mode})`, true, "wrong-host-mode");
      return;
    }
    current.pending = undefined;
    clearTimer(current);
    if (response.type === "hello_ack") {
      current.mode = response.mode;
      console.info("[DayTrace] Handshake completed");
      sync(current);
      return;
    }

    if (pending.type === "browser.context" && pending.eventType !== "state_sync") {
      console.debug(`[DayTrace] Activity event acknowledged (${pending.eventType})`);
    } else console.info("[DayTrace] State synchronized");
    if (state === "synchronizing") {
      update("connected");
      if (attempts > 0) void save(null);
      attempts = 0;
      delay = FIRST_DELAY_MS;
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
    clearTimeout(restartTimer);
    update("connecting");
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
    update("handshaking");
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
    update("connecting");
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
          update("blocked", recovery.error);
          if (alarm) await alarms.clear(RECONNECT_ALARM);
          return;
        }
        if (recovery.retryAt > Date.now()) {
          retryAt = recovery.retryAt;
          update("waiting", recovery.error);
          if (hostMode === "production" && retryAt - Date.now() <= RESTART_DELAY_MS) scheduleRestart();
          if (alarm?.scheduledTime !== retryAt) await armRetry(retryAt);
          return;
        }
      }
      if (alarm) {
        await alarms.clear(RECONNECT_ALARM).catch(() => console.warn("[DayTrace] Could not clear native retry alarm"));
      }
      if (generation === lifecycle) connect();
    });
  }

  function reset(): Promise<void> {
    lifecycle++;
    clearTimeout(restartTimer);
    if (connection) close(connection);
    state = "disabled";
    attempts = 0;
    delay = FIRST_DELAY_MS;
    return save(null);
  }

  function stop(): Promise<void> {
    const cleared = reset();
    update("disabled");
    return cleared;
  }

  function reconnect(): Promise<void> {
    if (state === "connecting" || state === "synchronizing" ||
        (state === "handshaking" && hostMode !== "production")) return operations;
    void reset();
    return start();
  }

  function publish(event: ActivityEvent): void {
    const current = connection;
    if (!current || state === "handshaking") return;
    const paused = event.state.status === "inactive" && event.state.reason === "tracking-paused";
    const replacesBacklog = event.state.status !== "active" && (queue.length > 0 || needsResync);
    if (paused || replacesBacklog) {
      queue.length = 0;
      needsResync = false;
      if ((!paused && replacesBacklog) || (state === "synchronizing" && !current.pending)) {
        event = { ...event, type: "state_sync" };
      }
    }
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

  function getSnapshot(): ConnectionSnapshot {
    return { state, error, hostMode: connection?.mode ?? null };
  }

  return { start, stop, reconnect, publish, onRetryAlarm, getSnapshot };
}
