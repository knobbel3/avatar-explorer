import type { OutfitScales } from "@/lib/types";
import {
  vec3Div,
  vec3Lerp,
  vec3Mul,
  type AvatarPartScaleType,
  type RbxInstance,
  type RbxVec3,
} from "./types";

type ProportionMap = Record<string, RbxVec3>;

const ONE: RbxVec3 = { x: 1, y: 1, z: 1 };

/** Studio 0x14db06c50: Classic -> ProportionsNormal target multipliers */
export const MAP_CLASSIC_NORMAL: ProportionMap = {
  Head: { x: 0.942, y: 0.942, z: 0.942 },
  UpperTorso: { x: 1.033, y: 1.309, z: 1.14 },
  LowerTorso: { x: 1.033, y: 1.309, z: 1.14 },
  LeftUpperArm: { x: 1.129, y: 1.342, z: 1.132 },
  RightUpperArm: { x: 1.129, y: 1.342, z: 1.132 },
  LeftLowerArm: { x: 1.129, y: 1.342, z: 1.132 },
  RightLowerArm: { x: 1.129, y: 1.342, z: 1.132 },
  LeftHand: { x: 1.066, y: 1.174, z: 1.231 },
  RightHand: { x: 1.066, y: 1.174, z: 1.231 },
  LeftUpperLeg: { x: 1.023, y: 1.506, z: 1.023 },
  RightUpperLeg: { x: 1.023, y: 1.506, z: 1.023 },
  LeftLowerLeg: { x: 1.023, y: 1.506, z: 1.023 },
  RightLowerLeg: { x: 1.023, y: 1.506, z: 1.023 },
  LeftFoot: { x: 1.079, y: 1.267, z: 1.129 },
  RightFoot: { x: 1.079, y: 1.267, z: 1.129 },
};

/** Studio 0x14db06c90: Classic -> ProportionsSlender target multipliers */
export const MAP_CLASSIC_SLENDER: ProportionMap = {
  Head: { x: 0.896289, y: 0.942, z: 0.896289 },
  UpperTorso: { x: 0.905346, y: 1.204232, z: 1.013333 },
  LowerTorso: { x: 0.985687, y: 1.004605, z: 1.013333 },
  LeftUpperArm: { x: 1.003556, y: 1.207921, z: 1.006222 },
  RightUpperArm: { x: 1.003556, y: 1.207921, z: 1.006222 },
  LeftLowerArm: { x: 1.003556, y: 1.207921, z: 1.006222 },
  RightLowerArm: { x: 1.003556, y: 1.207921, z: 1.006222 },
  LeftHand: { x: 0.947556, y: 1.174, z: 1.094222 },
  RightHand: { x: 0.947556, y: 1.174, z: 1.094222 },
  LeftUpperLeg: { x: 0.976145, y: 1.40093, z: 0.909333 },
  RightUpperLeg: { x: 0.976145, y: 1.40093, z: 0.909333 },
  LeftLowerLeg: { x: 0.976145, y: 1.300518, z: 0.909333 },
  RightLowerLeg: { x: 0.976145, y: 1.300518, z: 0.909333 },
  LeftFoot: { x: 1.02958, y: 1.133274, z: 1.003556 },
  RightFoot: { x: 1.02958, y: 1.133274, z: 1.003556 },
};

/** Studio 0x14db06cd0: Native ProportionsNormal base scale */
export const MAP_PROPORTION_NORMAL: ProportionMap = {
  Head: { x: 0.625, y: 0.625, z: 0.625 },
  UpperTorso: { x: 0.986193, y: 1.228501, z: 1.082251 },
  LowerTorso: { x: 0.986193, y: 1.228501, z: 1.082251 },
  LeftUpperArm: { x: 0.892061, y: 1.468429, z: 1.033058 },
  RightUpperArm: { x: 0.892061, y: 1.468429, z: 1.033058 },
  LeftLowerArm: { x: 0.892061, y: 1.468429, z: 1.033058 },
  RightLowerArm: { x: 0.892061, y: 1.468429, z: 1.033058 },
  LeftHand: { x: 0.719424, y: 1.034126, z: 0.832639 },
  RightHand: { x: 0.719424, y: 1.034126, z: 0.832639 },
  LeftUpperLeg: { x: 1.022495, y: 1.228501, z: 0.94697 },
  RightUpperLeg: { x: 1.022495, y: 1.228501, z: 0.94697 },
  LeftLowerLeg: { x: 1.022495, y: 1.228501, z: 0.94697 },
  RightLowerLeg: { x: 1.022495, y: 1.228501, z: 0.94697 },
  LeftFoot: { x: 0.712251, y: 1.049318, z: 1.074114 },
  RightFoot: { x: 0.712251, y: 1.049318, z: 1.074114 },
};

/** Studio 0x14db06d10: Native ProportionsSlender base scale */
export const MAP_PROPORTION_SLENDER: ProportionMap = {
  Head: { x: 0.594672, y: 0.625, z: 0.594672 },
  UpperTorso: { x: 0.864324, y: 1.130176, z: 0.962001 },
  LowerTorso: { x: 0.941024, y: 0.942825, z: 0.962001 },
  LeftUpperArm: { x: 0.792943, y: 1.321718, z: 0.918274 },
  RightUpperArm: { x: 0.792943, y: 1.321718, z: 0.918274 },
  LeftLowerArm: { x: 0.792943, y: 1.321718, z: 0.918274 },
  RightLowerArm: { x: 0.792943, y: 1.321718, z: 0.918274 },
  LeftHand: { x: 0.639488, y: 1.034126, z: 0.740124 },
  RightHand: { x: 0.639488, y: 1.034126, z: 0.740124 },
  LeftUpperLeg: { x: 0.975663, y: 1.142792, z: 0.841751 },
  RightUpperLeg: { x: 0.975663, y: 1.142792, z: 0.841751 },
  LeftLowerLeg: { x: 0.975663, y: 1.060882, z: 0.841751 },
  RightLowerLeg: { x: 0.975663, y: 1.060882, z: 0.841751 },
  LeftFoot: { x: 0.679629, y: 0.938567, z: 0.954768 },
  RightFoot: { x: 0.679629, y: 0.938567, z: 0.954768 },
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function clampMinScale(v: RbxVec3): RbxVec3 {
  return {
    x: Math.max(0.01, v.x),
    y: Math.max(0.01, v.y),
    z: Math.max(0.01, v.z),
  };
}

export function parseAvatarPartScaleType(raw?: string | null): AvatarPartScaleType {
  if (raw === "ProportionsNormal") return "ProportionsNormal";
  if (raw === "ProportionsSlender") return "ProportionsSlender";
  return "Classic";
}

/**
 * Matches Studio Humanoid::getAvatarPartScaleType (0x1450d49a0).
 */
export function getAvatarPartScaleTypeFromInstance(
  inst: RbxInstance | null | undefined
): AvatarPartScaleType {
  if (!inst) return "Classic";
  for (const ch of inst.children) {
    if (ch.name === "AvatarPartScaleType" && typeof ch.properties.Value === "string") {
      return parseAvatarPartScaleType(ch.properties.Value);
    }
  }
  return "Classic";
}

/**
 * Exact replica of Studio's Humanoid::getPartTypeAndProportionScale (0x1450d4d80).
 * Interpolates between Normal and Slender maps by `proportion`, blends from `(1,1,1)`
 * by `bodyType`, then divides component-wise by `nativeScaleType`'s reference entry.
 */
export function getPartTypeAndProportionScale(
  partName: string,
  proportion: number,
  bodyType: number,
  targetPartScaleType: AvatarPartScaleType,
  nativeScaleType: AvatarPartScaleType = targetPartScaleType
): RbxVec3 {
  const p = clamp01(proportion);
  const bt = clamp01(bodyType);

  const isTargetClassic = targetPartScaleType === "Classic";
  const normalMap = isTargetClassic ? MAP_CLASSIC_NORMAL : MAP_PROPORTION_NORMAL;
  const slenderMap = isTargetClassic ? MAP_CLASSIC_SLENDER : MAP_PROPORTION_SLENDER;

  const normal = normalMap[partName];
  const slender = slenderMap[partName];
  if (!normal || !slender) {
    return ONE;
  }

  const target = vec3Lerp(normal, slender, p);
  const scaled = vec3Lerp(ONE, target, bt);

  let refVec = ONE;
  if (nativeScaleType === "ProportionsNormal") {
    refVec = normal;
  } else if (nativeScaleType === "ProportionsSlender") {
    refVec = slender;
  }

  return vec3Div(scaled, refVec);
}

/**
 * Matches Studio's computeBodyScales (0x1450c46f0) per-part slider multiplier.
 */
export function computeUserScaleForPart(partName: string, scales: OutfitScales): RbxVec3 {
  if (partName === "Head") {
    const h = Math.max(0.01, Number.isFinite(scales.head) ? scales.head : 1);
    return { x: h, y: h, z: h };
  }
  return {
    x: Math.max(0.01, Number.isFinite(scales.width) ? scales.width : 1),
    y: Math.max(0.01, Number.isFinite(scales.height) ? scales.height : 1),
    z: Math.max(0.01, Number.isFinite(scales.depth) ? scales.depth : 1),
  };
}

/**
 * Computes the complete Studio scale vector applied to a body part's OriginalSize
 * and attachment OriginalPositions.
 */
export function computeBodyPartScale(
  partName: string,
  scales: OutfitScales,
  partScaleType: AvatarPartScaleType,
  rigType: "R6" | "R15"
): RbxVec3 {
  if (rigType === "R6") return ONE;
  const userScale = computeUserScaleForPart(partName, scales);
  const propScale = getPartTypeAndProportionScale(
    partName,
    scales.proportion ?? 0,
    scales.bodyType ?? 0,
    partScaleType,
    partScaleType
  );
  return clampMinScale(vec3Mul(userScale, propScale));
}

/**
 * Exact replica of Studio's Humanoid::getAccessoryHandleScale (0x1450cfaa0 -> 0x1450cf690).
 * Notice C++ passes (targetPartScaleType = attachedPartScaleType, nativeScaleType = handleScaleType).
 */
export function computeAccessoryHandleScale(
  attachedPartName: string,
  scales: OutfitScales,
  handleScaleType: AvatarPartScaleType,
  attachedPartScaleType: AvatarPartScaleType,
  rigType: "R6" | "R15"
): RbxVec3 {
  if (rigType === "R6") return ONE;
  const userScale = computeUserScaleForPart(attachedPartName, scales);
  const propScale = getPartTypeAndProportionScale(
    attachedPartName,
    scales.proportion ?? 0,
    scales.bodyType ?? 0,
    attachedPartScaleType,
    handleScaleType
  );
  return clampMinScale(vec3Mul(userScale, propScale));
}
