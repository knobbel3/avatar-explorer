import * as THREE from "three";
import { R15_JOINTS, R6_JOINTS } from "./canonical-rigs";
import {
  cframeToMatrix4,
  getPropBool,
  getPropCFrame,
  getPropNumber,
  identityCFrame,
  type RbxCFrame,
  type RbxInstance,
} from "./types";

interface PoseKeyframe {
  time: number;
  transform: RbxCFrame;
  rotation: THREE.Quaternion;
}

export type BodyMotion = "idle" | "walk" | "run" | "jump" | "fall" | "climb" | "swim" | "emote";
export type BodyAnimationFailureReason =
  | "denied"
  | "missing"
  | "unavailable"
  | "malformed"
  | "incompatible"
  | "unsupported"
  | "cycle"
  | "limit";

export type BodyAnimationLoadResult =
  | {
      status: "ready" | "partial";
      assetId: number;
      resolvedAssetId: number;
      animation: BodyAnimation;
      warnings: string[];
    }
  | {
      status: "error";
      assetId: number;
      reason: BodyAnimationFailureReason;
      message: string;
      failedAssetId?: number;
    };

export class BodyAnimationParseError extends Error {
  constructor(
    public readonly reason: "malformed" | "incompatible" | "unsupported" | "limit",
    message: string
  ) {
    super(message);
    this.name = "BodyAnimationParseError";
  }
}

export interface BodyAnimation {
  rigType: "R6" | "R15";
  duration: number;
  loop: boolean;
  frames: Array<{ time: number; transforms: Map<string, RbxCFrame> }>;
  tracks: Map<string, PoseKeyframe[]>;
  unsupportedInterpolation: boolean;
  unsupported: {
    easing: boolean;
    weights: boolean;
    facial: boolean;
    curves: boolean;
    poses: boolean;
  };
}

export function bodyPoseKey(parent: string, child: string): string {
  return `${parent}\0${child}`;
}

export function isAnimationCurveClass(className: string): boolean {
  return className === "CurveAnimation" || /curve$/i.test(className);
}

const MAX_POSE_NODES = 100_000;

export function parseBodyAnimation(sequence: RbxInstance, rigType: "R6" | "R15"): BodyAnimation {
  if (sequence.className !== "KeyframeSequence") {
    throw new BodyAnimationParseError("unsupported", `Unsupported body animation type: ${sequence.className}`);
  }
  const joints = rigType === "R15" ? R15_JOINTS : R6_JOINTS;
  const validKeys = new Set(joints.map((joint) => bodyPoseKey(joint.parent, joint.child)));
  validKeys.add(bodyPoseKey("HumanoidRootPart", rigType === "R15" ? "LowerTorso" : "Torso"));
  const frames: BodyAnimation["frames"] = [];
  let unsupportedInterpolation = false;
  const unsupported = { easing: false, weights: false, facial: false, curves: false, poses: false };
  const unsupportedKeys = new Set<string>();
  const visited = new Set<RbxInstance>();

  for (const keyframe of sequence.children) {
    if (keyframe.className !== "Keyframe") {
      if (isAnimationCurveClass(keyframe.className)) unsupported.curves = true;
      if (keyframe.className === "NumberPose") unsupported.facial = true;
      continue;
    }
    const time = getPropNumber(keyframe, -1, "Time");
    if (time < 0) {
      throw new BodyAnimationParseError("malformed", "Body animation has an invalid keyframe time");
    }
    const transforms = new Map<string, RbxCFrame>();

    const stack = keyframe.children.map((node) => ({ node, parentName: null as string | null }));
    while (stack.length) {
      const { node, parentName } = stack.pop()!;
      if (visited.has(node)) {
        throw new BodyAnimationParseError("malformed", "Body animation has a cyclic pose hierarchy");
      }
      visited.add(node);
      if (visited.size > MAX_POSE_NODES) {
        throw new BodyAnimationParseError("limit", "Body animation exceeds the pose limit");
      }

      let nextParent = parentName;
      if (node.className === "NumberPose") {
        unsupported.facial = true;
      } else if (isAnimationCurveClass(node.className)) {
        unsupported.curves = true;
      } else if (node.className === "Pose") {
        const key = parentName === null ? null : bodyPoseKey(parentName, node.name);
        const weight = node.properties.Weight;
        const easing = node.properties.EasingStyle;
        const badWeight = weight !== undefined &&
          (typeof weight !== "number" || !Number.isFinite(weight) || weight !== 1);
        const badEasing = easing !== undefined &&
          (typeof easing !== "number" || !Number.isFinite(easing) || easing !== 0);
        if (key && validKeys.has(key)) {
          unsupported.weights ||= badWeight;
          unsupported.easing ||= badEasing;
          const transform = getPropCFrame(node, "CFrame") ?? identityCFrame();
          const { position, rotation } = transform;
          if (
            !position || !Array.isArray(rotation) || rotation.length !== 9 ||
            ![position.x, position.y, position.z, ...rotation].every(Number.isFinite)
          ) {
            throw new BodyAnimationParseError("malformed", `Body animation has an invalid pose for ${node.name}`);
          }
          if (badWeight || badEasing) {
            unsupportedInterpolation = true;
            unsupportedKeys.add(key);
          }
          transforms.set(key, transform);
        } else if (key) {
          unsupported.poses = true;
        }
        nextParent = node.name;
      }

      for (const child of node.children) stack.push({ node: child, parentName: nextParent });
    }
    frames.push({ time, transforms });
  }
  if (frames.length === 0) {
    throw new BodyAnimationParseError(
      unsupported.curves || unsupported.facial ? "unsupported" : "malformed",
      unsupported.curves
        ? "Curve-based animation is unsupported"
        : unsupported.facial
          ? "Facial NumberPose animation is unsupported"
          : "Body animation has no keyframes"
    );
  }

  const tracks = new Map<string, PoseKeyframe[]>();
  let compatiblePoseCount = 0;
  for (const frame of frames) {
    for (const [key, transform] of frame.transforms) {
      compatiblePoseCount++;
      if (unsupportedKeys.has(key)) continue;
      let track = tracks.get(key);
      if (!track) {
        track = [];
        tracks.set(key, track);
      }
      track.push({
        time: frame.time,
        transform,
        rotation: new THREE.Quaternion().setFromRotationMatrix(cframeToMatrix4(transform)),
      });
    }
  }
  if (compatiblePoseCount === 0) {
    throw new BodyAnimationParseError(
      unsupported.facial || unsupported.curves ? "unsupported" : "incompatible",
      unsupported.facial
        ? "Animation contains unsupported facial NumberPose tracks and no compatible body poses"
        : unsupported.curves
          ? "Animation contains unsupported curve tracks and no compatible body poses"
          : `Body animation has no compatible ${rigType} rig poses`
    );
  }
  for (const track of tracks.values()) track.sort((a, b) => a.time - b.time);

  return {
    rigType,
    duration: frames.reduce((duration, frame) => Math.max(duration, frame.time), 0),
    loop: getPropBool(sequence, false, "Loop"),
    frames,
    tracks,
    unsupportedInterpolation,
    unsupported,
  };
}

export function referenceBodyPose(
  animation: BodyAnimation,
  thumbnailKeyframe?: number
): ReadonlyMap<string, RbxCFrame> {
  const index =
    thumbnailKeyframe && Number.isInteger(thumbnailKeyframe) &&
      thumbnailKeyframe > 0 && thumbnailKeyframe <= animation.frames.length
      ? thumbnailKeyframe - 1
      : Math.ceil(animation.frames.length / 2) - 1;
  return animation.frames[index].transforms;
}

function interpolatePose(a: PoseKeyframe, b: PoseKeyframe, alpha: number): RbxCFrame {
  const rotation = new THREE.Quaternion().copy(a.rotation).slerp(b.rotation, alpha);
  const matrix = new THREE.Matrix4().makeRotationFromQuaternion(rotation);
  const e = matrix.elements;
  return {
    position: {
      x: a.transform.position.x + (b.transform.position.x - a.transform.position.x) * alpha,
      y: a.transform.position.y + (b.transform.position.y - a.transform.position.y) * alpha,
      z: a.transform.position.z + (b.transform.position.z - a.transform.position.z) * alpha,
    },
    rotation: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]],
  };
}

export function sampleBodyAnimation(
  animation: BodyAnimation,
  time: number,
  options?: { allowPartial?: boolean }
): Map<string, RbxCFrame> {
  if (!Number.isFinite(time)) throw new Error("Body animation time must be finite");
  if (animation.unsupportedInterpolation && !options?.allowPartial) {
    throw new Error("Body animation uses unsupported easing or pose weights");
  }
  const duration = animation.duration;
  const sampleTime = animation.loop && duration > 0
    ? ((time % duration) + duration) % duration
    : Math.max(0, Math.min(time, duration));
  const result = new Map<string, RbxCFrame>();
  for (const [key, track] of animation.tracks) {
    if (sampleTime <= track[0].time) {
      result.set(key, track[0].transform);
      continue;
    }
    const last = track[track.length - 1];
    if (sampleTime >= last.time) {
      result.set(key, last.transform);
      continue;
    }
    let low = 0;
    let high = track.length - 1;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (track[mid].time <= sampleTime) low = mid;
      else high = mid;
    }
    const a = track[low];
    const b = track[high];
    result.set(key, interpolatePose(a, b, (sampleTime - a.time) / (b.time - a.time)));
  }
  return result;
}
