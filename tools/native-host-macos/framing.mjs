import { endianness } from "node:os";
import { MAX_MESSAGE_BYTES } from "../../extension/dist/native-protocol.js";

const littleEndian = endianness() === "LE";
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function encodeFrame(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length === 0 || body.length > MAX_MESSAGE_BYTES) throw new Error("Invalid frame size");
  const header = Buffer.alloc(4);
  if (littleEndian) header.writeUInt32LE(body.length);
  else header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}

export function decodeFrame(body) {
  let text;
  try {
    text = utf8.decode(body);
  } catch {
    return { error: "invalid_utf8" };
  }
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "invalid_json" };
  }
}

export async function* readFrames(input) {
  const header = Buffer.alloc(4);
  let target = header;
  let filled = 0;

  for await (const chunk of input) {
    let offset = 0;
    while (offset < chunk.length) {
      const count = Math.min(target.length - filled, chunk.length - offset);
      chunk.copy(target, filled, offset, offset + count);
      filled += count;
      offset += count;
      if (filled < target.length) continue;

      filled = 0;
      if (target === header) {
        const length = littleEndian ? header.readUInt32LE() : header.readUInt32BE();
        if (length === 0 || length > MAX_MESSAGE_BYTES) throw new Error("Invalid frame size");
        target = Buffer.alloc(length);
      } else {
        yield target;
        target = header;
      }
    }
  }
  if (target !== header || filled !== 0) throw new Error("Truncated frame at EOF");
}
