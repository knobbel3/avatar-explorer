import { isRbxmBinary, parseRbxm } from "./rbxm-parser";
import { isRbxmxXml, parseRbxmx } from "./rbxmx-parser";
import type { RbxInstance } from "./types";

const utf8Decoder = new TextDecoder("utf-8");

export function parseRobloxModel(bytes: Uint8Array): RbxInstance[] {
  if (isRbxmBinary(bytes)) {
    return parseRbxm(bytes);
  }
  const text = utf8Decoder.decode(bytes);
  if (isRbxmxXml(text)) {
    return parseRbxmx(text);
  }
  throw new Error("Unrecognized Roblox model format (expected RBXM or RBXMX)");
}
