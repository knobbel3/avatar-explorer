import type { CompositeSlot, RbxCFrame, RbxVec3 } from "./types";

export const DEFAULT_CLASSIC_FACE_ID = 144080495;

export const DEFAULT_R15_V2_MESH_IDS: Record<string, number> = {
  UpperTorso: 7430071038,
  LowerTorso: 7430071109,
  LeftUpperArm: 7430071044,
  LeftLowerArm: 7430071005,
  LeftHand: 7430070991,
  RightUpperArm: 7430071041,
  RightLowerArm: 7430071013,
  RightHand: 7430070997,
  LeftUpperLeg: 7430071065,
  LeftLowerLeg: 7430071049,
  LeftFoot: 7430071039,
  RightUpperLeg: 7430071119,
  RightLowerLeg: 7430071105,
  RightFoot: 7430071082,
};

export const DEFAULT_R15_V2_CAGE_IDS: Record<string, number> = {
  UpperTorso: 7430071117,
  LowerTorso: 7430071134,
  Head: 11445808011,
  LeftUpperArm: 7430071112,
  LeftLowerArm: 7430071121,
  LeftHand: 7430071100,
  RightUpperArm: 7430071148,
  RightLowerArm: 7430071157,
  RightHand: 7430071147,
  LeftUpperLeg: 7430071131,
  LeftLowerLeg: 7430071153,
  LeftFoot: 7430071146,
  RightUpperLeg: 7430071161,
  RightLowerLeg: 7430071172,
  RightFoot: 7430071175,
};

export type FallbackBoxLayout =
  | "torso"
  | "torso-upper"
  | "torso-lower"
  | "limb"
  | "limb-upper"
  | "limb-lower"
  | "limb-hand"
  | "head";

export interface CanonicalAttachmentSpec {
  position: RbxVec3;
  rotation?: RbxCFrame["rotation"];
}

export interface CanonicalR15PartSpec {
  name: string;
  slot: CompositeSlot;
  defaultMeshId: number | null;
  defaultCageId: number | null;
  fallbackBoxLayout: FallbackBoxLayout;
  originalSize: RbxVec3;
  attachments: Record<string, CanonicalAttachmentSpec>;
}

const ID_ROT: RbxCFrame["rotation"] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const GRIP_ROT: RbxCFrame["rotation"] = [1, 0, 0, 0, 0, 1, 0, -1, 0];

function att(x: number, y: number, z: number, rotation = ID_ROT): CanonicalAttachmentSpec {
  return { position: { x, y, z }, rotation };
}

/**
 * Official Studio characterR15DynamicHeadV2.rbxm geometry & attachment coordinates
 * (with Classic Head NeckRigAttachment = [0, -0.5, 0] matching Studio classic R15).
 */
export const CANONICAL_R15_PARTS: CanonicalR15PartSpec[] = [
  {
    name: "LowerTorso",
    slot: "torso",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LowerTorso,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LowerTorso,
    fallbackBoxLayout: "torso-lower",
    originalSize: { x: 2.0, y: 0.4001, z: 1.0 },
    attachments: {
      RootRigAttachment: att(0, -0.19997, 0),
      WaistRigAttachment: att(0, 0.20002, 0),
      LeftHipRigAttachment: att(-0.5, -0.19997, 0),
      RightHipRigAttachment: att(0.5, -0.19997, -0.00002),
      WaistBackAttachment: att(0, -0.19997, 0.5),
      WaistCenterAttachment: att(0, -0.19997, 0),
      WaistFrontAttachment: att(0, -0.19997, -0.5),
    },
  },
  {
    name: "UpperTorso",
    slot: "torso",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.UpperTorso,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.UpperTorso,
    fallbackBoxLayout: "torso-upper",
    originalSize: { x: 2.0, y: 1.6, z: 1.0 },
    attachments: {
      WaistRigAttachment: att(0, -0.79999, 0),
      NeckRigAttachment: att(0, 0.80002, 0),
      NeckAttachment: att(0, 0.80002, 0),
      LeftShoulderRigAttachment: att(-1.0, 0.56302, 0),
      RightShoulderRigAttachment: att(1.0, 0.56302, 0),
      LeftCollarAttachment: att(-1.0, 0.80002, 0),
      RightCollarAttachment: att(1.0, 0.80002, 0),
      BodyFrontAttachment: att(0, -0.19999, -0.5),
      BodyBackAttachment: att(0, -0.19999, 0.5),
    },
  },
  {
    name: "Head",
    slot: "head",
    defaultMeshId: null,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.Head,
    fallbackBoxLayout: "head",
    originalSize: { x: 1.2, y: 1.2, z: 1.2 },
    attachments: {
      NeckRigAttachment: att(0, -0.5, 0),
      HatAttachment: att(0, 0.6, 0),
      HairAttachment: att(0, 0.6, 0),
      FaceFrontAttachment: att(0, 0, -0.6),
      FaceCenterAttachment: att(0, 0, 0),
    },
  },
  {
    name: "LeftUpperArm",
    slot: "leftArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftUpperArm,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftUpperArm,
    fallbackBoxLayout: "limb-upper",
    originalSize: { x: 1.0, y: 1.1687, z: 1.0 },
    attachments: {
      LeftShoulderRigAttachment: att(0.5, 0.39433, 0),
      LeftElbowRigAttachment: att(0.00048, -0.33406, 0),
      LeftShoulderAttachment: att(0, 0.58433, 0),
    },
  },
  {
    name: "LeftLowerArm",
    slot: "leftArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftLowerArm,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftLowerArm,
    fallbackBoxLayout: "limb-lower",
    originalSize: { x: 1.0, y: 1.0519, z: 1.0 },
    attachments: {
      LeftElbowRigAttachment: att(0.00048, 0.25869, 0),
      LeftWristRigAttachment: att(0.00048, -0.50093, 0),
    },
  },
  {
    name: "LeftHand",
    slot: "leftArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftHand,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftHand,
    fallbackBoxLayout: "limb-hand",
    originalSize: { x: 1.0, y: 0.3001, z: 1.0 },
    attachments: {
      LeftWristRigAttachment: att(0.00048, 0.12505, 0),
      LeftGripAttachment: att(0, -0.14995, 0, GRIP_ROT),
    },
  },
  {
    name: "RightUpperArm",
    slot: "rightArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightUpperArm,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightUpperArm,
    fallbackBoxLayout: "limb-upper",
    originalSize: { x: 1.0, y: 1.1687, z: 1.0 },
    attachments: {
      RightShoulderRigAttachment: att(-0.5, 0.39433, 0),
      RightElbowRigAttachment: att(0, -0.33417, 0),
      RightShoulderAttachment: att(0, 0.58433, 0),
    },
  },
  {
    name: "RightLowerArm",
    slot: "rightArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightLowerArm,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightLowerArm,
    fallbackBoxLayout: "limb-lower",
    originalSize: { x: 1.0, y: 1.0519, z: 1.0 },
    attachments: {
      RightElbowRigAttachment: att(0, 0.25858, 0),
      RightWristRigAttachment: att(0, -0.50093, 0),
    },
  },
  {
    name: "RightHand",
    slot: "rightArm",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightHand,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightHand,
    fallbackBoxLayout: "limb-hand",
    originalSize: { x: 1.0, y: 0.3001, z: 1.0 },
    attachments: {
      RightWristRigAttachment: att(0, 0.12505, 0),
      RightGripAttachment: att(0, -0.14995, 0, GRIP_ROT),
    },
  },
  {
    name: "LeftUpperLeg",
    slot: "leftLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftUpperLeg,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftUpperLeg,
    fallbackBoxLayout: "limb-upper",
    originalSize: { x: 1.0, y: 1.2166, z: 0.9999 },
    attachments: {
      LeftHipRigAttachment: att(0, 0.42078, 0),
      LeftKneeRigAttachment: att(0, -0.4011, 0),
    },
  },
  {
    name: "LeftLowerLeg",
    slot: "leftLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftLowerLeg,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftLowerLeg,
    fallbackBoxLayout: "limb-lower",
    originalSize: { x: 1.0, y: 1.1931, z: 1.0 },
    attachments: {
      LeftKneeRigAttachment: att(0, 0.37902, 0),
      LeftAnkleRigAttachment: att(0, -0.54716, 0),
    },
  },
  {
    name: "LeftFoot",
    slot: "leftLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.LeftFoot,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.LeftFoot,
    fallbackBoxLayout: "limb-hand",
    originalSize: { x: 1.0, y: 0.3, z: 1.0 },
    attachments: {
      LeftAnkleRigAttachment: att(0, 0.10194, 0),
      LeftFootAttachment: att(0.01828, -0.15346, -0.05026),
    },
  },
  {
    name: "RightUpperLeg",
    slot: "rightLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightUpperLeg,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightUpperLeg,
    fallbackBoxLayout: "limb-upper",
    originalSize: { x: 1.0, y: 1.2166, z: 0.9999 },
    attachments: {
      RightHipRigAttachment: att(0, 0.42078, -0.00007),
      RightKneeRigAttachment: att(0, -0.40095, -0.00002),
    },
  },
  {
    name: "RightLowerLeg",
    slot: "rightLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightLowerLeg,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightLowerLeg,
    fallbackBoxLayout: "limb-lower",
    originalSize: { x: 1.0, y: 1.1931, z: 1.0 },
    attachments: {
      RightKneeRigAttachment: att(0, 0.37917, 0.00003),
      RightAnkleRigAttachment: att(0, -0.54716, 0.00008),
    },
  },
  {
    name: "RightFoot",
    slot: "rightLeg",
    defaultMeshId: DEFAULT_R15_V2_MESH_IDS.RightFoot,
    defaultCageId: DEFAULT_R15_V2_CAGE_IDS.RightFoot,
    fallbackBoxLayout: "limb-hand",
    originalSize: { x: 1.0, y: 0.3, z: 1.0 },
    attachments: {
      RightAnkleRigAttachment: att(0, 0.10194, 0.00008),
      RightFootAttachment: att(-0.01828, -0.15346, -0.05026),
    },
  },
];

export const R15_JOINTS: Array<{
  jointName: string;
  parent: string;
  child: string;
  attachmentName: string;
}> = [
  { jointName: "Waist", parent: "LowerTorso", child: "UpperTorso", attachmentName: "WaistRigAttachment" },
  { jointName: "Neck", parent: "UpperTorso", child: "Head", attachmentName: "NeckRigAttachment" },
  {
    jointName: "LeftShoulder",
    parent: "UpperTorso",
    child: "LeftUpperArm",
    attachmentName: "LeftShoulderRigAttachment",
  },
  {
    jointName: "LeftElbow",
    parent: "LeftUpperArm",
    child: "LeftLowerArm",
    attachmentName: "LeftElbowRigAttachment",
  },
  {
    jointName: "LeftWrist",
    parent: "LeftLowerArm",
    child: "LeftHand",
    attachmentName: "LeftWristRigAttachment",
  },
  {
    jointName: "RightShoulder",
    parent: "UpperTorso",
    child: "RightUpperArm",
    attachmentName: "RightShoulderRigAttachment",
  },
  {
    jointName: "RightElbow",
    parent: "RightUpperArm",
    child: "RightLowerArm",
    attachmentName: "RightElbowRigAttachment",
  },
  {
    jointName: "RightWrist",
    parent: "RightLowerArm",
    child: "RightHand",
    attachmentName: "RightWristRigAttachment",
  },
  {
    jointName: "LeftHip",
    parent: "LowerTorso",
    child: "LeftUpperLeg",
    attachmentName: "LeftHipRigAttachment",
  },
  {
    jointName: "LeftKnee",
    parent: "LeftUpperLeg",
    child: "LeftLowerLeg",
    attachmentName: "LeftKneeRigAttachment",
  },
  {
    jointName: "LeftAnkle",
    parent: "LeftLowerLeg",
    child: "LeftFoot",
    attachmentName: "LeftAnkleRigAttachment",
  },
  {
    jointName: "RightHip",
    parent: "LowerTorso",
    child: "RightUpperLeg",
    attachmentName: "RightHipRigAttachment",
  },
  {
    jointName: "RightKnee",
    parent: "RightUpperLeg",
    child: "RightLowerLeg",
    attachmentName: "RightKneeRigAttachment",
  },
  {
    jointName: "RightAnkle",
    parent: "RightLowerLeg",
    child: "RightFoot",
    attachmentName: "RightAnkleRigAttachment",
  },
];

export interface CanonicalR6PartSpec {
  name: string;
  slot: CompositeSlot;
  /** Official Roblox Enum.BodyPart value: 0=Head, 1=Torso, 2=LeftArm, 3=RightArm, 4=LeftLeg, 5=RightLeg */
  bodyPartEnum: number;
  size: RbxVec3;
  attachments: Record<string, CanonicalAttachmentSpec>;
}

export const CANONICAL_R6_PARTS: CanonicalR6PartSpec[] = [
  {
    name: "Torso",
    slot: "torso",
    bodyPartEnum: 1,
    size: { x: 2, y: 2, z: 1 },
    attachments: {
      NeckAttachment: att(0, 1, 0),
      BodyFrontAttachment: att(0, 0, -0.5),
      BodyBackAttachment: att(0, 0, 0.5),
      LeftCollarAttachment: att(-1, 1, 0),
      RightCollarAttachment: att(1, 1, 0),
      WaistFrontAttachment: att(0, -1, -0.5),
      WaistCenterAttachment: att(0, -1, 0),
      WaistBackAttachment: att(0, -1, 0.5),
    },
  },
  {
    name: "Head",
    slot: "head",
    bodyPartEnum: 0,
    size: { x: 1.2, y: 1.2, z: 1.2 },
    attachments: {
      HatAttachment: att(0, 0.6, 0),
      HairAttachment: att(0, 0.6, 0),
      FaceFrontAttachment: att(0, 0, -0.6),
      FaceCenterAttachment: att(0, 0, 0),
    },
  },
  {
    name: "Left Arm",
    slot: "leftArm",
    bodyPartEnum: 2,
    size: { x: 1, y: 2, z: 1 },
    attachments: {
      LeftShoulderAttachment: att(0, 1, 0),
      LeftGripAttachment: att(0, -1, 0, GRIP_ROT),
    },
  },
  {
    name: "Right Arm",
    slot: "rightArm",
    bodyPartEnum: 3,
    size: { x: 1, y: 2, z: 1 },
    attachments: {
      RightShoulderAttachment: att(0, 1, 0),
      RightGripAttachment: att(0, -1, 0, GRIP_ROT),
    },
  },
  {
    name: "Left Leg",
    slot: "leftLeg",
    bodyPartEnum: 4,
    size: { x: 1, y: 2, z: 1 },
    attachments: {
      LeftFootAttachment: att(0, -1, 0),
    },
  },
  {
    name: "Right Leg",
    slot: "rightLeg",
    bodyPartEnum: 5,
    size: { x: 1, y: 2, z: 1 },
    attachments: {
      RightFootAttachment: att(0, -1, 0),
    },
  },
];

export const R6_JOINTS: Array<{
  jointName: string;
  parent: string;
  child: string;
  c0Pos: [number, number, number];
  c1Pos: [number, number, number];
}> = [
  { jointName: "Neck", parent: "Torso", child: "Head", c0Pos: [0, 1, 0], c1Pos: [0, -0.5, 0] },
  {
    jointName: "Left Shoulder",
    parent: "Torso",
    child: "Left Arm",
    c0Pos: [-1, 0.5, 0],
    c1Pos: [0.5, 0.5, 0],
  },
  {
    jointName: "Right Shoulder",
    parent: "Torso",
    child: "Right Arm",
    c0Pos: [1, 0.5, 0],
    c1Pos: [-0.5, 0.5, 0],
  },
  {
    jointName: "Left Hip",
    parent: "Torso",
    child: "Left Leg",
    c0Pos: [-0.5, -1, 0],
    c1Pos: [0, 1, 0],
  },
  {
    jointName: "Right Hip",
    parent: "Torso",
    child: "Right Leg",
    c0Pos: [0.5, -1, 0],
    c1Pos: [0, 1, 0],
  },
];
