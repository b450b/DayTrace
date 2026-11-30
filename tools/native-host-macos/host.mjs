import { readFileSync } from "node:fs";
import { decodeFrame, encodeFrame, readFrames } from "./framing.mjs";
import {
  PROTOCOL_VERSION, asObject, isBrowserContext, isHello, isMessageId, isProtocolVersion,
} from "../../extension/dist/native-protocol.js";

const HOST_VERSION = "0.1.0";
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}\/$/u;

function log(message) {
  console.error(`[DayTrace Host] ${message}`);
}

function error(code, replyTo = null) {
  return { protocolVersion: PROTOCOL_VERSION, type: "error", replyTo, code, retryable: false };
}

function createSession() {
  let sessionId;
  let sequence = 0;
  return function accept(value) {
    const message = asObject(value);
    if (!message) return error("invalid_message");
    const replyTo = isMessageId(message.messageId) ? message.messageId : null;
    if (isProtocolVersion(message.protocolVersion) && message.protocolVersion !== PROTOCOL_VERSION) {
      return error("unsupported_version", replyTo);
    }
    if (message.type === "hello") {
      if (!isHello(message)) return error("invalid_message", replyTo);
      if (sessionId) return error("unexpected_message", replyTo);
      sessionId = message.sessionId;
      log("Handshake accepted");
      return { protocolVersion: PROTOCOL_VERSION, type: "hello_ack", replyTo, hostVersion: HOST_VERSION, mode: "development" };
    }
    if (message.type !== "browser.context") return error("invalid_message", replyTo);
    if (!isBrowserContext(message)) return error("invalid_message", replyTo);
    if (!sessionId || message.sessionId !== sessionId || (sequence === 0 && message.eventType !== "state_sync")) {
      return error("unexpected_message", replyTo);
    }
    if (message.sequence <= sequence) return error("invalid_sequence", replyTo);
    sequence = message.sequence;
    return { protocolVersion: PROTOCOL_VERSION, type: "ack", replyTo, status: "accepted" };
  };
}

async function main([manifestPath, origin]) {
  let allowedOrigins;
  try {
    ({ allowed_origins: allowedOrigins } = JSON.parse(readFileSync(manifestPath, "utf8")));
  } catch {
    log("Registration manifest could not be read");
    return 1;
  }
  if (typeof origin !== "string" || origin.length !== 52 || !EXTENSION_ORIGIN.test(origin) ||
      !Array.isArray(allowedOrigins) || allowedOrigins.length !== 1 || allowedOrigins[0] !== origin) {
    log("Extension origin rejected");
    return 1;
  }
  const accept = createSession();
  log("Process started");
  // A closed reader can emit an error as well as invoking the write callback.
  process.stdout.on("error", () => {});
  try {
    for await (const body of readFrames(process.stdin)) {
      const decoded = decodeFrame(body);
      const response = decoded.error ? error(decoded.error) : accept(decoded.value);
      if (response.type === "error") log(`Message rejected (${response.code})`);
      await new Promise((resolve, reject) => {
        process.stdout.write(encodeFrame(response), failure => failure ? reject(failure) : resolve());
      });
    }
    return 0;
  } catch (failure) {
    if (failure.code === "EPIPE") return 0;
    log(failure.message === "Invalid frame size" || failure.message === "Truncated frame at EOF"
      ? failure.message : "Native stream failed");
    return 1;
  } finally {
    log("Connection closed");
  }
}

process.exitCode = await main(process.argv.slice(2));
