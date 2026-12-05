import * as THREE from "three";
import type { Roblox3DAabb, Roblox3DCameraSpec } from "../types";
import type { BodyAnimation, BodyAnimationLoadResult, BodyMotion } from "./body-animation";
import type { VirtualCharacterModel } from "./character-datamodel";

export type AvatarPartScaleType = "Classic" | "ProportionsNormal" | "ProportionsSlender";
export type CompositeSlot = "torso" | "leftArm" | "rightArm" | "leftLeg" | "rightLeg" | "head";

export interface RbxVec3 {
  x: number;
  y: number;
  z: number;
}

export interface RbxColor3 {
  r: number;
  g: number;
  b: number;
}

export interface RbxCFrame {
  position: RbxVec3;
  /** Row-major 3x3 rotation matrix: [R00, R01, R02, R10, R11, R12, R20, R21, R22] */
  rotation: [number, number, number, number, number, number, number, number, number];
}

export type RbxPropertyValue =
  | string
  | number
  | boolean
  | null
  | RbxVec3
  | RbxColor3
  | RbxCFrame
  | Uint8Array
  | { uri?: string; object?: RbxInstance | null }
  | RbxInstance;

export interface RbxInstance {
  id: number;
  className: string;
  name: string;
  properties: Record<string, RbxPropertyValue>;
  children: RbxInstance[];
}

export interface BodyAnimationPlayer {
  duration: number;
  loop: boolean;
  advance(deltaSeconds: number): boolean;
}

export type AvatarAnimationLoadResult =
  | {
      status: "ready" | "partial";
      assetId: number;
      resolvedAssetId: number;
      player: BodyAnimationPlayer;
      warnings: string[];
    }
  | Extract<BodyAnimationLoadResult, { status: "error" }>;

export interface ComposedAvatarResult {
  character: VirtualCharacterModel;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  accessoriesGroup: THREE.Group;
  aabb: Roblox3DAabb;
  camera: Roblox3DCameraSpec;
  loadedItems: number;
  warnings: string[];
  animation: BodyAnimationPlayer | null;
  createAnimationPlayer?(animation: BodyAnimation): BodyAnimationPlayer;
  loadAnimation?(
    assetId: number,
    options?: { motion?: BodyMotion; signal?: AbortSignal }
  ): Promise<AvatarAnimationLoadResult>;
  dispose(): void;
}

export interface AnimatableComposedAvatarResult extends ComposedAvatarResult {
  createAnimationPlayer(animation: BodyAnimation): BodyAnimationPlayer;
  loadAnimation(
    assetId: number,
    options?: { motion?: BodyMotion; signal?: AbortSignal }
  ): Promise<AvatarAnimationLoadResult>;
}

export function vec3(x = 0, y = 0, z = 0): RbxVec3 {
  return { x, y, z };
}

export function vec3Add(a: RbxVec3, b: RbxVec3): RbxVec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: RbxVec3, b: RbxVec3): RbxVec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Mul(a: RbxVec3, b: RbxVec3): RbxVec3 {
  return { x: a.x * b.x, y: a.y * b.y, z: a.z * b.z };
}

export function vec3Div(a: RbxVec3, b: RbxVec3): RbxVec3 {
  return {
    x: b.x !== 0 ? a.x / b.x : a.x,
    y: b.y !== 0 ? a.y / b.y : a.y,
    z: b.z !== 0 ? a.z / b.z : a.z,
  };
}

export function vec3Scale(a: RbxVec3, s: number): RbxVec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vec3Lerp(a: RbxVec3, b: RbxVec3, t: number): RbxVec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function identityCFrame(x = 0, y = 0, z = 0): RbxCFrame {
  return {
    position: { x, y, z },
    rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
}

export function cframeScalePosition(cf: RbxCFrame, s: RbxVec3): RbxCFrame {
  return {
    position: {
      x: cf.position.x * s.x,
      y: cf.position.y * s.y,
      z: cf.position.z * s.z,
    },
    rotation: cf.rotation,
  };
}

export function cframeMultiply(a: RbxCFrame, b: RbxCFrame): RbxCFrame {
  const [a00, a01, a02, a10, a11, a12, a20, a21, a22] = a.rotation;
  const [b00, b01, b02, b10, b11, b12, b20, b21, b22] = b.rotation;
  return {
    position: {
      x: a.position.x + a00 * b.position.x + a01 * b.position.y + a02 * b.position.z,
      y: a.position.y + a10 * b.position.x + a11 * b.position.y + a12 * b.position.z,
      z: a.position.z + a20 * b.position.x + a21 * b.position.y + a22 * b.position.z,
    },
    rotation: [
      a00 * b00 + a01 * b10 + a02 * b20,
      a00 * b01 + a01 * b11 + a02 * b21,
      a00 * b02 + a01 * b12 + a02 * b22,
      a10 * b00 + a11 * b10 + a12 * b20,
      a10 * b01 + a11 * b11 + a12 * b21,
      a10 * b02 + a11 * b12 + a12 * b22,
      a20 * b00 + a21 * b10 + a22 * b20,
      a20 * b01 + a21 * b11 + a22 * b21,
      a20 * b02 + a21 * b12 + a22 * b22,
    ],
  };
}

export function cframeInverse(cf: RbxCFrame): RbxCFrame {
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = cf.rotation;
  const { x, y, z } = cf.position;
  return {
    position: {
      x: -(r00 * x + r10 * y + r20 * z),
      y: -(r01 * x + r11 * y + r21 * z),
      z: -(r02 * x + r12 * y + r22 * z),
    },
    rotation: [r00, r10, r20, r01, r11, r21, r02, r12, r22],
  };
}

export function cframeFromEulerYXZ(
  rxRad: number,
  ryRad: number,
  rzRad: number,
  pos: RbxVec3 = { x: 0, y: 0, z: 0 }
): RbxCFrame {
  // Matches Roblox CFrame.fromEulerAnglesYXZ(rx, ry, rz)
  const cx = Math.cos(rxRad);
  const sx = Math.sin(rxRad);
  const cy = Math.cos(ryRad);
  const sy = Math.sin(ryRad);
  const cz = Math.cos(rzRad);
  const sz = Math.sin(rzRad);
  return {
    position: { x: pos.x, y: pos.y, z: pos.z },
    rotation: [
      cy * cz + sy * sx * sz,
      -cy * sz + sy * sx * cz,
      sy * cx,
      cx * sz,
      cx * cz,
      -sx,
      -sy * cz + cy * sx * sz,
      sy * sz + cy * sx * cz,
      cy * cx,
    ],
  };
}

export function cframeToMatrix4(cf: RbxCFrame): THREE.Matrix4 {
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = cf.rotation;
  const { x, y, z } = cf.position;
  return new THREE.Matrix4().set(
    r00, r01, r02, x,
    r10, r11, r12, y,
    r20, r21, r22, z,
    0, 0, 0, 1
  );
}

export function applyMatrix4ToObject(obj: THREE.Object3D, mat: THREE.Matrix4): void {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  mat.decompose(pos, quat, scale);
  obj.position.copy(pos);
  obj.quaternion.copy(quat);
  obj.scale.copy(scale);
}

export function extractAssetId(raw: unknown): number | null {
  if (raw == null) return null;
  let str = "";
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : null;
  }
  if (typeof raw === "string") {
    str = raw.trim();
  } else if (typeof raw === "object" && "uri" in raw) {
    const uri = (raw as { uri?: unknown }).uri;
    if (typeof uri === "string") str = uri.trim();
  }
  if (!str) return null;

  if (/^\d+$/.test(str)) {
    const id = Number(str);
    return id > 0 ? id : null;
  }

  const rbxMatch = str.match(/rbxassetid:\/\/(\d+)/i);
  if (rbxMatch) {
    const id = Number(rbxMatch[1]);
    return id > 0 ? id : null;
  }

  const urlMatch = str.match(/[?&]id=(\d+)/i);
  if (urlMatch) {
    const id = Number(urlMatch[1]);
    return id > 0 ? id : null;
  }

  const trailingMatch = str.match(/\/(?:asset|catalog|library)\/(\d+)/i);
  if (trailingMatch) {
    const id = Number(trailingMatch[1]);
    return id > 0 ? id : null;
  }

  return null;
}

export function getPropString(inst: RbxInstance, ...names: string[]): string {
  for (const name of names) {
    const v = inst.properties[name];
    if (typeof v === "string") return v;
    if (v && typeof v === "object" && "uri" in v && typeof v.uri === "string") return v.uri;
  }
  return "";
}

export function getPropAssetId(inst: RbxInstance | null | undefined, ...names: string[]): number | null {
  if (!inst) return null;
  for (const name of names) {
    const id = extractAssetId(inst.properties[name]);
    if (id !== null) return id;
  }
  return null;
}

export function getPropNumber(inst: RbxInstance, fallback: number, ...names: string[]): number {
  for (const name of names) {
    const v = inst.properties[name];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return fallback;
}

export function getPropBool(inst: RbxInstance, fallback: boolean, ...names: string[]): boolean {
  for (const name of names) {
    const v = inst.properties[name];
    if (typeof v === "boolean") return v;
  }
  return fallback;
}

export function getPropVec3(inst: RbxInstance, ...names: string[]): RbxVec3 | null {
  for (const name of names) {
    const v = inst.properties[name];
    if (v && typeof v === "object" && "x" in v && "y" in v && "z" in v) {
      return v as RbxVec3;
    }
  }
  return null;
}

export function getPropColor3(inst: RbxInstance, ...names: string[]): RbxColor3 | null {
  for (const name of names) {
    const v = inst.properties[name];
    if (v && typeof v === "object" && "r" in v && "g" in v && "b" in v) {
      return v as RbxColor3;
    }
  }
  return null;
}

export function getPropCFrame(inst: RbxInstance, ...names: string[]): RbxCFrame | null {
  for (const name of names) {
    const v = inst.properties[name];
    if (v && typeof v === "object" && "position" in v && "rotation" in v) {
      return v as RbxCFrame;
    }
  }
  return null;
}

export function findChildByName(parent: RbxInstance, name: string): RbxInstance | null {
  const lower = name.toLowerCase();
  for (const ch of parent.children) {
    if (ch.name.toLowerCase() === lower) return ch;
  }
  return null;
}

export function findDescendantsByClass(roots: RbxInstance[], className: string): RbxInstance[] {
  const out: RbxInstance[] = [];
  const visit = (node: RbxInstance) => {
    if (node.className === className) out.push(node);
    for (const ch of node.children) visit(ch);
  };
  for (const r of roots) visit(r);
  return out;
}

export function findFirstDescendantByClass(
  roots: RbxInstance[],
  className: string
): RbxInstance | null {
  for (const r of roots) {
    if (r.className === className) return r;
    const found = findFirstDescendantByClass(r.children, className);
    if (found) return found;
  }
  return null;
}
