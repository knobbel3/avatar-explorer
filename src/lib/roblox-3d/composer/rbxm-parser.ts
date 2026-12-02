import { decompress as zstdDecompress } from "fzstd";
import type { RbxCFrame, RbxColor3, RbxInstance, RbxPropertyValue, RbxVec3 } from "./types";

const RBXM_MAGIC = [0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21]; // "<roblox!"

const NORMAL_VECTORS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],  // 0: Right (+X)
  [0, 1, 0],  // 1: Top (+Y)
  [0, 0, 1],  // 2: Back (+Z)
  [-1, 0, 0], // 3: Left (-X)
  [0, -1, 0], // 4: Bottom (-Y)
  [0, 0, -1], // 5: Front (-Z)
];

function orientationFromId(idByte: number): RbxCFrame["rotation"] {
  const code = idByte - 1;
  const xIdx = Math.floor(code / 6);
  const yIdx = code % 6;
  const rx = NORMAL_VECTORS[xIdx];
  const ry = NORMAL_VECTORS[yIdx];
  if (!rx || !ry) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const zx = rx[1] * ry[2] - rx[2] * ry[1];
  const zy = rx[2] * ry[0] - rx[0] * ry[2];
  const zz = rx[0] * ry[1] - rx[1] * ry[0];
  return [rx[0], ry[0], zx, rx[1], ry[1], zy, rx[2], ry[2], zz];
}

function lz4BlockDecompress(src: Uint8Array, uncompSize: number): Uint8Array {
  const dst = new Uint8Array(uncompSize);
  let sp = 0;
  let dp = 0;
  while (sp < src.length) {
    const token = src[sp++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b: number;
      do {
        b = src[sp++];
        litLen += b;
      } while (b === 255 && sp < src.length);
    }
    dst.set(src.subarray(sp, sp + litLen), dp);
    sp += litLen;
    dp += litLen;
    if (sp >= src.length) break;

    const offset = src[sp] | (src[sp + 1] << 8);
    sp += 2;
    if (offset <= 0) break;

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b: number;
      do {
        b = src[sp++];
        matchLen += b;
      } while (b === 255 && sp < src.length);
    }
    for (let i = 0; i < matchLen; i++) {
      dst[dp] = dst[dp - offset];
      dp++;
    }
  }
  return dst;
}

function decompressChunk(src: Uint8Array, compLen: number, uncompLen: number): Uint8Array {
  if (compLen === 0) return src;
  // Zstd magic: 28 b5 2f fd
  if (
    src.length >= 4 &&
    src[0] === 0x28 &&
    src[1] === 0xb5 &&
    src[2] === 0x2f &&
    src[3] === 0xfd
  ) {
    return zstdDecompress(src);
  }
  return lz4BlockDecompress(src, uncompLen);
}

class BinaryReader {
  private readonly view: DataView;
  private readonly decoder = new TextDecoder("utf-8");
  offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  readU8(): number {
    return this.bytes[this.offset++];
  }

  readU16LE(): number {
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readI32LE(): number {
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readU32LE(): number {
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readF32LE(): number {
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readF64LE(): number {
    const v = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return v;
  }

  readBytes(len: number): Uint8Array {
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readStringU32(): string {
    const len = this.readU32LE();
    if (len === 0) return "";
    const slice = this.readBytes(len);
    return this.decoder.decode(slice);
  }

  skip(n: number): void {
    this.offset += n;
  }
}

function uninterleaveU32(r: BinaryReader, count: number): Uint32Array {
  const raw = r.readBytes(count * 4);
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] =
      ((raw[i] << 24) |
        (raw[count + i] << 16) |
        (raw[count * 2 + i] << 8) |
        raw[count * 3 + i]) >>>
      0;
  }
  return out;
}

function untransformI32(u: number): number {
  return (u >>> 1) ^ -(u & 1);
}

const floatScratch = new DataView(new ArrayBuffer(4));

function unrotateRbxFloat(u: number): number {
  const rotated = ((u >>> 1) | ((u & 1) << 31)) >>> 0;
  floatScratch.setUint32(0, rotated, false);
  return floatScratch.getFloat32(0, false);
}

function readInterleavedF32Array(r: BinaryReader, count: number): number[] {
  const words = uninterleaveU32(r, count);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = unrotateRbxFloat(words[i]);
  }
  return out;
}

function readInterleavedI32Array(r: BinaryReader, count: number): number[] {
  const words = uninterleaveU32(r, count);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = untransformI32(words[i]);
  }
  return out;
}

function readReferentsArray(r: BinaryReader, count: number): number[] {
  const deltas = readInterleavedI32Array(r, count);
  const out = new Array<number>(count);
  let acc = 0;
  for (let i = 0; i < count; i++) {
    acc += deltas[i];
    out[i] = acc;
  }
  return out;
}

interface PendingProp {
  classId: number;
  name: string;
  values: RbxPropertyValue[];
}

export function isRbxmBinary(bytes: Uint8Array): boolean {
  if (bytes.length < 32) return false;
  for (let i = 0; i < RBXM_MAGIC.length; i++) {
    if (bytes[i] !== RBXM_MAGIC[i]) return false;
  }
  return true;
}

export function parseRbxm(bytes: Uint8Array): RbxInstance[] {
  if (!isRbxmBinary(bytes)) {
    throw new Error("Invalid binary RBXM header");
  }

  const fileReader = new BinaryReader(bytes);
  fileReader.skip(14); // 8B "<roblox!" + 6B signature "\x89\xff\r\n\x1a\n"
  const version = fileReader.readU16LE();
  if (version !== 0) {
    throw new Error(`Unsupported RBXM format version: ${version}`);
  }
  const classCount = fileReader.readU32LE();
  const instanceCount = fileReader.readU32LE();
  fileReader.skip(8); // reserved

  const instancesById = new Map<number, RbxInstance>();
  const classInstances = new Map<number, number[]>();
  const sharedStrings: Uint8Array[] = [];
  const pendingRefProps: Array<{ classId: number; name: string; refs: number[] }> = [];
  const parentLinks: Array<{ childId: number; parentId: number }> = [];

  void classCount;
  void instanceCount;

  while (fileReader.remaining >= 16) {
    const tagBytes = fileReader.readBytes(4);
    const tag = String.fromCharCode(tagBytes[0], tagBytes[1], tagBytes[2], tagBytes[3]);
    const compLen = fileReader.readU32LE();
    const uncompLen = fileReader.readU32LE();
    fileReader.skip(4); // reserved

    const payloadLen = compLen === 0 ? uncompLen : compLen;
    if (payloadLen > fileReader.remaining) break;
    const rawPayload = fileReader.readBytes(payloadLen);

    if (tag === "END\0") break;
    if (tag === "META") continue;

    const data = decompressChunk(rawPayload, compLen, uncompLen);
    const r = new BinaryReader(data);

    if (tag === "SSTR") {
      const sstrVer = r.readU32LE();
      void sstrVer;
      const count = r.readU32LE();
      for (let i = 0; i < count; i++) {
        r.skip(16); // MD5 hash
        const len = r.readU32LE();
        sharedStrings.push(r.readBytes(len));
      }
    } else if (tag === "INST") {
      const classId = r.readU32LE();
      const className = r.readStringU32();
      const objectFormat = r.readU8();
      const count = r.readU32LE();
      const ids = readReferentsArray(r, count);
      if (objectFormat === 1) {
        r.skip(count); // service flags
      }
      classInstances.set(classId, ids);
      for (const id of ids) {
        instancesById.set(id, {
          id,
          className,
          name: className,
          properties: {},
          children: [],
        });
      }
    } else if (tag === "PROP") {
      const classId = r.readU32LE();
      const propName = r.readStringU32();
      if (r.remaining < 1) continue;
      const typeId = r.readU8();
      const ids = classInstances.get(classId);
      if (!ids || ids.length === 0) continue;
      const count = ids.length;

      const parsed = readPropValues(r, typeId, count, sharedStrings);
      if (!parsed) continue;

      if (parsed.isRefArray) {
        pendingRefProps.push({ classId, name: propName, refs: parsed.refs });
      } else {
        for (let i = 0; i < count; i++) {
          const inst = instancesById.get(ids[i]);
          if (!inst) continue;
          const val = parsed.values[i];
          inst.properties[propName] = val;
          if (propName === "Name" && typeof val === "string" && val) {
            inst.name = val;
          }
        }
      }
    } else if (tag === "PRNT") {
      const prntVer = r.readU8();
      void prntVer;
      const linkCount = r.readU32LE();
      const childIds = readReferentsArray(r, linkCount);
      const parentIds = readReferentsArray(r, linkCount);
      for (let i = 0; i < linkCount; i++) {
        parentLinks.push({ childId: childIds[i], parentId: parentIds[i] });
      }
    }
  }

  // Resolve referent properties once all instances exist
  for (const refProp of pendingRefProps) {
    const ids = classInstances.get(refProp.classId);
    if (!ids) continue;
    for (let i = 0; i < ids.length; i++) {
      const inst = instancesById.get(ids[i]);
      if (!inst) continue;
      const targetId = refProp.refs[i];
      inst.properties[refProp.name] = targetId >= 0 ? instancesById.get(targetId) ?? null : null;
    }
  }

  // Assemble parent-child hierarchy
  const roots: RbxInstance[] = [];
  const hasParent = new Set<number>();

  for (const { childId, parentId } of parentLinks) {
    const child = instancesById.get(childId);
    if (!child) continue;
    if (parentId >= 0) {
      const parent = instancesById.get(parentId);
      if (parent) {
        parent.children.push(child);
        hasParent.add(childId);
        continue;
      }
    }
    roots.push(child);
    hasParent.add(childId);
  }

  for (const inst of instancesById.values()) {
    if (!hasParent.has(inst.id)) {
      roots.push(inst);
    }
  }

  return roots;
}

function readPropValues(
  r: BinaryReader,
  typeId: number,
  count: number,
  sharedStrings: Uint8Array[]
): { isRefArray: false; values: RbxPropertyValue[] } | { isRefArray: true; refs: number[] } | null {
  switch (typeId) {
    case 0x01: {
      // String
      const values: string[] = [];
      for (let i = 0; i < count; i++) values.push(r.readStringU32());
      return { isRefArray: false, values };
    }
    case 0x02: {
      // Bool
      const raw = r.readBytes(count);
      const values = Array.from(raw, (b) => b !== 0);
      return { isRefArray: false, values };
    }
    case 0x03: {
      // Int32
      return { isRefArray: false, values: readInterleavedI32Array(r, count) };
    }
    case 0x04: {
      // Float32
      return { isRefArray: false, values: readInterleavedF32Array(r, count) };
    }
    case 0x05: {
      // Float64
      const values: number[] = [];
      for (let i = 0; i < count; i++) values.push(r.readF64LE());
      return { isRefArray: false, values };
    }
    case 0x0b: {
      // BrickColor
      const words = uninterleaveU32(r, count);
      return { isRefArray: false, values: Array.from(words) };
    }
    case 0x0c: {
      // Color3 (3 interleaved rfloat32 channels)
      const rs = readInterleavedF32Array(r, count);
      const gs = readInterleavedF32Array(r, count);
      const bs = readInterleavedF32Array(r, count);
      const values: RbxColor3[] = [];
      for (let i = 0; i < count; i++) {
        values.push({ r: rs[i], g: gs[i], b: bs[i] });
      }
      return { isRefArray: false, values };
    }
    case 0x0d: {
      // Vector2
      const xs = readInterleavedF32Array(r, count);
      const ys = readInterleavedF32Array(r, count);
      return { isRefArray: false, values: xs.map((x, i) => ({ x, y: ys[i], z: 0 })) };
    }
    case 0x0e: {
      // Vector3
      const xs = readInterleavedF32Array(r, count);
      const ys = readInterleavedF32Array(r, count);
      const zs = readInterleavedF32Array(r, count);
      const values: RbxVec3[] = [];
      for (let i = 0; i < count; i++) {
        values.push({ x: xs[i], y: ys[i], z: zs[i] });
      }
      return { isRefArray: false, values };
    }
    case 0x10: {
      // CFrame
      const rotations: RbxCFrame["rotation"][] = [];
      for (let i = 0; i < count; i++) {
        const oid = r.readU8();
        if (oid === 0) {
          rotations.push([
            r.readF32LE(), r.readF32LE(), r.readF32LE(),
            r.readF32LE(), r.readF32LE(), r.readF32LE(),
            r.readF32LE(), r.readF32LE(), r.readF32LE(),
          ]);
        } else {
          rotations.push(orientationFromId(oid));
        }
      }
      const xs = readInterleavedF32Array(r, count);
      const ys = readInterleavedF32Array(r, count);
      const zs = readInterleavedF32Array(r, count);
      const values: RbxCFrame[] = [];
      for (let i = 0; i < count; i++) {
        values.push({
          position: { x: xs[i], y: ys[i], z: zs[i] },
          rotation: rotations[i],
        });
      }
      return { isRefArray: false, values };
    }
    case 0x12: {
      // Enum (interleaved uint32)
      const words = uninterleaveU32(r, count);
      return { isRefArray: false, values: Array.from(words) };
    }
    case 0x13: {
      // Referent
      return { isRefArray: true, refs: readReferentsArray(r, count) };
    }
    case 0x1a: {
      // Color3uint8 (R plane, G plane, B plane)
      const rs = r.readBytes(count);
      const gs = r.readBytes(count);
      const bs = r.readBytes(count);
      const values: RbxColor3[] = [];
      for (let i = 0; i < count; i++) {
        values.push({ r: rs[i] / 255, g: gs[i] / 255, b: bs[i] / 255 });
      }
      return { isRefArray: false, values };
    }
    case 0x1b: {
      // Int64 (interleaved 64-bit zigzag -> safe JS number)
      const raw = r.readBytes(count * 8);
      const values: number[] = [];
      for (let i = 0; i < count; i++) {
        let hi =
          ((raw[i] << 24) |
            (raw[count + i] << 16) |
            (raw[count * 2 + i] << 8) |
            raw[count * 3 + i]) >>>
          0;
        let lo =
          ((raw[count * 4 + i] << 24) |
            (raw[count * 5 + i] << 16) |
            (raw[count * 6 + i] << 8) |
            raw[count * 7 + i]) >>>
          0;
        const val = (BigInt(hi) << BigInt(32)) | BigInt(lo);
        const signed = (val >> BigInt(1)) ^ -(val & BigInt(1));
        values.push(Number(signed));
      }
      return { isRefArray: false, values };
    }
    case 0x1c: {
      // SharedString
      const indices = uninterleaveU32(r, count);
      const values: Uint8Array[] = [];
      for (let i = 0; i < count; i++) {
        values.push(sharedStrings[indices[i]] || new Uint8Array(0));
      }
      return { isRefArray: false, values };
    }
    case 0x1e: {
      // OptionalCoordinateFrame: nested CFrame type byte (0x10) + CFrames + Bool array (0x02 + count bools)
      const innerType = r.readU8();
      if (innerType !== 0x10) return null;
      const inner = readPropValues(r, 0x10, count, sharedStrings);
      if (!inner || inner.isRefArray) return null;
      if (r.remaining < 1 + count) return inner;
      const presenceType = r.readU8();
      if (presenceType !== 0x02) return inner;
      const flags = r.readBytes(count);
      const values = inner.values.map((v, i) => (flags[i] !== 0 ? v : null));
      return { isRefArray: false, values };
    }
    case 0x22: {
      // Modern Roblox Content property (sourceTypes are plain interleaved u32 enum: 0=None, 1=Uri, 2=Object)
      const sourceTypes = Array.from(uninterleaveU32(r, count));
      const uriCount = r.readU32LE();
      const uris: string[] = [];
      for (let i = 0; i < uriCount; i++) uris.push(r.readStringU32());
      const objectCount = r.readU32LE();
      const objRefs = objectCount > 0 ? readReferentsArray(r, objectCount) : [];
      const externalCount = r.readU32LE();
      if (externalCount > 0) readReferentsArray(r, externalCount);

      void objRefs;
      let uriCursor = 0;
      const values: RbxPropertyValue[] = [];
      for (let i = 0; i < count; i++) {
        if (sourceTypes[i] === 1) {
          values.push({ uri: uris[uriCursor++] || "" });
        } else {
          values.push(null);
        }
      }
      return { isRefArray: false, values };
    }
    default:
      // Safely ignore property types not needed by the 3D composer (PhysicalProperties, Sequences, etc.)
      return null;
  }
}

export type { PendingProp };
