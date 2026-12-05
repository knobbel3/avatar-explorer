import type {
  OutfitBodyColors,
  OutfitItemAdjustment,
  OutfitScales,
} from "@/lib/types";
import {
  CANONICAL_R15_PARTS,
  CANONICAL_R6_PARTS,
  R15_JOINTS,
  R6_JOINTS,
} from "./canonical-rigs";
import {
  computeAccessoryHandleScale,
  computeBodyPartScale,
} from "./proportion-tables";
import {
  cframeFromEulerYXZ,
  cframeInverse,
  cframeMultiply,
  cframeScalePosition,
  getPropCFrame,
  getPropVec3,
  identityCFrame,
  vec3Mul,
  type AvatarPartScaleType,
  type CompositeSlot,
  type RbxCFrame,
  type RbxInstance,
  type RbxVec3,
} from "./types";
import { bodyPoseKey } from "./body-animation";

export interface VirtualAttachment {
  name: string;
  originalPosition: RbxVec3;
  originalRotation: RbxCFrame["rotation"];
  cframe: RbxCFrame;
}

export interface VirtualSurfaceAppearance {
  colorMapId: number | null;
  normalMapId: number | null;
  roughnessMapId: number | null;
  metalnessMapId: number | null;
  alphaMode: "overlay" | "tintmask" | "transparent" | "opaque";
  colorHex: string | null;
}

export interface VirtualSpecialMesh {
  meshType: number;
  meshId: number | null;
  textureId: number | null;
  scale: RbxVec3;
  offset: RbxVec3;
  vertexColorHex: string | null;
}

export interface VirtualCharacterMesh {
  bodyPartEnum: number;
  meshId: number | null;
  baseTextureId: number | null;
  overlayTextureId: number | null;
}

export interface VirtualBodyPart {
  name: string;
  slot: CompositeSlot;
  className: "MeshPart" | "Part";
  meshId: number | null;
  fallbackMeshId?: number | null;
  cageMeshId: number | null;
  initialSize: RbxVec3 | null;
  originalSize: RbxVec3;
  size: RbxVec3;
  scaleType: AvatarPartScaleType;
  appliedScale: RbxVec3;
  textureId: number | null;
  surfaceAppearance: VirtualSurfaceAppearance | null;
  specialMesh: VirtualSpecialMesh | null;
  characterMesh: VirtualCharacterMesh | null;
  doubleSided: boolean;
  transparency: number;
  colorHex: string;
  noFace: boolean;
  isCustomAsset: boolean;
  attachments: Map<string, VirtualAttachment>;
  worldCFrame: RbxCFrame;
}

export interface VirtualMotor6D {
  name: string;
  part0: string;
  part1: string;
  attachmentName?: string;
  c0: RbxCFrame;
  c1: RbxCFrame;
  transform: RbxCFrame;
}

export interface VirtualWrapLayer {
  order: number;
  puffiness: number;
  referenceMeshId: number | null;
  cageMeshId: number | null;
}

export interface VirtualAccessory {
  assetId: number;
  name: string;
  assetType: string;
  accessoryKind: "rigid" | "layered" | "gear";
  handleClassName: string;
  meshId: number | null;
  initialSize: RbxVec3 | null;
  originalSize: RbxVec3;
  size: RbxVec3;
  scaleType: AvatarPartScaleType;
  specialMesh: VirtualSpecialMesh | null;
  textureId: number | null;
  surfaceAppearance: VirtualSurfaceAppearance | null;
  doubleSided: boolean;
  transparency: number;
  colorHex: string;
  attachedBodyPartName: string | null;
  attachmentName: string | null;
  handleAttachment: VirtualAttachment | null;
  autoScale: RbxVec3;
  adjustment: OutfitItemAdjustment | null;
  worldCFrame: RbxCFrame;
  worldScale: RbxVec3;
  wrapLayer: VirtualWrapLayer | null;
}

export interface VirtualHumanoidDescription {
  rigType: "R6" | "R15";
  scales: OutfitScales;
  bodyColors: OutfitBodyColors;
  shirtTextureId: number | null;
  pantsTextureId: number | null;
  tshirtTextureId: number | null;
  faceTextureId: number | null;
  defaultShirtApplied: boolean;
  defaultPantsApplied: boolean;
}

const IDENTITY_ROT: RbxCFrame["rotation"] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const GEAR_HOLD_ROT: RbxCFrame["rotation"] = [1, 0, 0, 0, 0, -1, 0, 1, 0];
const DEG_TO_RAD = Math.PI / 180;

/**
 * Extracts all Attachment and Vector3Value(*Attachment) nodes on a MeshPart / Part,
 * accumulating ancestor Bone CFrames recursively so R15+ skinned rigs resolve identically
 * to AssetCalculator.lua's getAttachmentCFrameInPartSpace.
 */
export function collectPartAttachments(inst: RbxInstance): Map<string, VirtualAttachment> {
  const result = new Map<string, VirtualAttachment>();

  const visit = (node: RbxInstance, boneTransform: RbxCFrame) => {
    for (const ch of node.children) {
      if (ch.className === "Bone") {
        const boneCF = getPropCFrame(ch, "CFrame") || identityCFrame();
        visit(ch, cframeMultiply(boneTransform, boneCF));
      } else if (ch.className === "Attachment") {
        const localCF = getPropCFrame(ch, "CFrame") || identityCFrame();
        const origValNode = ch.children.find(
          (c) => c.name === "OriginalPosition" && c.className === "Vector3Value"
        );
        const origPos = origValNode ? getPropVec3(origValNode, "Value") : null;
        const baseCF: RbxCFrame = {
          position: origPos ?? localCF.position,
          rotation: localCF.rotation,
        };
        const partSpaceCF = cframeMultiply(boneTransform, baseCF);
        result.set(ch.name, {
          name: ch.name,
          originalPosition: { ...partSpaceCF.position },
          originalRotation: [...partSpaceCF.rotation] as RbxCFrame["rotation"],
          cframe: partSpaceCF,
        });
      } else if (ch.className === "Vector3Value" && ch.name.endsWith("Attachment")) {
        const v = getPropVec3(ch, "Value");
        if (v) {
          const partSpaceCF = cframeMultiply(boneTransform, identityCFrame(v.x, v.y, v.z));
          result.set(ch.name, {
            name: ch.name,
            originalPosition: { ...partSpaceCF.position },
            originalRotation: [...partSpaceCF.rotation] as RbxCFrame["rotation"],
            cframe: partSpaceCF,
          });
        }
      }
    }
  };

  visit(inst, identityCFrame());
  return result;
}

export function slotBodyColor(slot: CompositeSlot, bodyColors: OutfitBodyColors): string {
  switch (slot) {
    case "head":
      return bodyColors.head;
    case "torso":
      return bodyColors.torso;
    case "leftArm":
      return bodyColors.leftArm;
    case "rightArm":
      return bodyColors.rightArm;
    case "leftLeg":
      return bodyColors.leftLeg;
    case "rightLeg":
      return bodyColors.rightLeg;
  }
}

export class VirtualCharacterModel {
  rigType: "R6" | "R15";
  humanoidDescription: VirtualHumanoidDescription;
  parts: Map<string, VirtualBodyPart>;
  joints: VirtualMotor6D[];
  accessories: VirtualAccessory[];
  hipHeight: number;
  warnings: string[];
  private rootBaseCFrame = identityCFrame();

  constructor(description: VirtualHumanoidDescription) {
    this.rigType = description.rigType;
    this.humanoidDescription = {
      ...description,
      scales: { ...description.scales },
      bodyColors: { ...description.bodyColors },
    };
    this.parts = new Map();
    this.joints = [];
    this.accessories = [];
    this.hipHeight = 0;
    this.warnings = [];

    this.initializeCanonicalParts();
  }

  private initializeCanonicalParts(): void {
    this.parts.clear();
    this.joints = [];

    if (this.rigType === "R6") {
      for (const spec of CANONICAL_R6_PARTS) {
        const atts = new Map<string, VirtualAttachment>();
        for (const [name, a] of Object.entries(spec.attachments)) {
          const rot = (a.rotation ?? IDENTITY_ROT) as RbxCFrame["rotation"];
          atts.set(name, {
            name,
            originalPosition: { ...a.position },
            originalRotation: [...rot] as RbxCFrame["rotation"],
            cframe: { position: { ...a.position }, rotation: [...rot] as RbxCFrame["rotation"] },
          });
        }
        this.parts.set(spec.name, {
          name: spec.name,
          slot: spec.slot,
          className: "Part",
          meshId: null,
          fallbackMeshId: null,
          cageMeshId: null,
          initialSize: null,
          originalSize: { ...spec.size },
          size: { ...spec.size },
          scaleType: "Classic",
          appliedScale: { x: 1, y: 1, z: 1 },
          textureId: null,
          surfaceAppearance: null,
          specialMesh: null,
          characterMesh: null,
          doubleSided: false,
          transparency: 0,
          colorHex: slotBodyColor(spec.slot, this.humanoidDescription.bodyColors),
          noFace: false,
          isCustomAsset: false,
          attachments: atts,
          worldCFrame: identityCFrame(),
        });
      }

      for (const j of R6_JOINTS) {
        this.joints.push({
          name: j.jointName,
          part0: j.parent,
          part1: j.child,
          c0: identityCFrame(j.c0Pos[0], j.c0Pos[1], j.c0Pos[2]),
          c1: identityCFrame(j.c1Pos[0], j.c1Pos[1], j.c1Pos[2]),
          transform: identityCFrame(),
        });
      }
      return;
    }

    for (const spec of CANONICAL_R15_PARTS) {
      const atts = new Map<string, VirtualAttachment>();
      for (const [name, a] of Object.entries(spec.attachments)) {
        const rot = (a.rotation ?? IDENTITY_ROT) as RbxCFrame["rotation"];
        atts.set(name, {
          name,
          originalPosition: { ...a.position },
          originalRotation: [...rot] as RbxCFrame["rotation"],
          cframe: { position: { ...a.position }, rotation: [...rot] as RbxCFrame["rotation"] },
        });
      }
      this.parts.set(spec.name, {
        name: spec.name,
        slot: spec.slot,
        className: "MeshPart",
        meshId: spec.defaultMeshId,
        fallbackMeshId: null,
        cageMeshId: spec.defaultCageId,
        initialSize: { ...spec.originalSize },
        originalSize: { ...spec.originalSize },
        size: { ...spec.originalSize },
        scaleType: "Classic",
        appliedScale: { x: 1, y: 1, z: 1 },
        textureId: null,
        surfaceAppearance: null,
        specialMesh: null,
        characterMesh: null,
        doubleSided: false,
        transparency: 0,
        colorHex: slotBodyColor(spec.slot, this.humanoidDescription.bodyColors),
        noFace: false,
        isCustomAsset: false,
        attachments: atts,
        worldCFrame: identityCFrame(),
      });
    }

    for (const j of R15_JOINTS) {
      this.joints.push({
        name: j.jointName,
        part0: j.parent,
        part1: j.child,
        attachmentName: j.attachmentName,
        c0: identityCFrame(),
        c1: identityCFrame(),
        transform: identityCFrame(),
      });
    }
  }

  /**
   * Matches Studio Humanoid scale application: computes each part's per-axis
   * multiplier from scales + AvatarPartScaleType, scales OriginalSize and
   * Attachment OriginalPositions, rebuilds rig joints, and re-solves accessories.
   */
  applyScales(scales: OutfitScales): void {
    this.humanoidDescription.scales = { ...scales };

    for (const part of this.parts.values()) {
      const applied = computeBodyPartScale(part.name, scales, part.scaleType, this.rigType);
      part.appliedScale = applied;
      part.size = vec3Mul(part.originalSize, applied);

      for (const att of part.attachments.values()) {
        att.cframe = {
          position: vec3Mul(att.originalPosition, applied),
          rotation: [...att.originalRotation] as RbxCFrame["rotation"],
        };
      }
    }

    this.buildRigFromAttachments();
    this.recomputeAccessories();
  }

  /**
   * Matches Studio Humanoid::BuildRigFromAttachments (0x1450c14f0).
   */
  buildRigFromAttachments(): void {
    const hasEquippedGear = this.accessories.some((a) => a.accessoryKind === "gear");
    const gearHoldTransform: RbxCFrame = {
      position: { x: 0, y: 0, z: 0 },
      rotation: GEAR_HOLD_ROT,
    };

    if (this.rigType === "R6") {
      const torso = this.parts.get("Torso");
      if (torso) {
        torso.worldCFrame = identityCFrame(0, 3, 0);
        this.rootBaseCFrame = torso.worldCFrame;
      }
      for (const j of this.joints) {
        j.transform =
          hasEquippedGear && j.name === "Right Shoulder" ? gearHoldTransform : identityCFrame();
        const p0 = this.parts.get(j.part0);
        const p1 = this.parts.get(j.part1);
        if (!p0 || !p1) continue;
        const c0xT = cframeMultiply(cframeMultiply(p0.worldCFrame, j.c0), j.transform);
        p1.worldCFrame = cframeMultiply(c0xT, cframeInverse(j.c1));
      }
      this.hipHeight = 0;
      return;
    }

    const lowerTorso = this.parts.get("LowerTorso");
    if (lowerTorso) {
      lowerTorso.worldCFrame = identityCFrame(0, 2.2, 0);
      this.rootBaseCFrame = lowerTorso.worldCFrame;
    }

    for (const j of this.joints) {
      j.transform =
        hasEquippedGear && j.name === "RightShoulder" ? gearHoldTransform : identityCFrame();
      const p0 = this.parts.get(j.part0);
      const p1 = this.parts.get(j.part1);
      if (!p0 || !p1) continue;

      if (j.attachmentName) {
        const att0 = p0.attachments.get(j.attachmentName);
        const att1 = p1.attachments.get(j.attachmentName);
        if (att0 && att1) {
          j.c0 = att0.cframe;
          j.c1 = att1.cframe;
        }
      }

      const c0xT = cframeMultiply(cframeMultiply(p0.worldCFrame, j.c0), j.transform);
      p1.worldCFrame = cframeMultiply(c0xT, cframeInverse(j.c1));
    }

    // Approximate HipHeight relative to ground (three-sync also grounds exact vertex bounds)
    let minY = Infinity;
    for (const part of this.parts.values()) {
      const bottom = part.worldCFrame.position.y - part.size.y * 0.5;
      if (bottom < minY) minY = bottom;
    }
    this.hipHeight = Number.isFinite(minY) && lowerTorso
      ? Math.max(0.5, lowerTorso.worldCFrame.position.y - minY)
      : 2.0;
  }

  applyPose(transforms: ReadonlyMap<string, RbxCFrame>): void {
    const rootName = this.rigType === "R15" ? "LowerTorso" : "Torso";
    const root = this.parts.get(rootName);
    if (root) {
      root.worldCFrame = cframeMultiply(
        this.rootBaseCFrame,
        transforms.get(bodyPoseKey("HumanoidRootPart", rootName)) ?? identityCFrame()
      );
    }

    const hasGear = this.accessories.some((accessory) => accessory.accessoryKind === "gear");
    for (const joint of this.joints) {
      const isGearShoulder =
        hasGear && (joint.name === "RightShoulder" || joint.name === "Right Shoulder");
      joint.transform = isGearShoulder
        ? { position: { x: 0, y: 0, z: 0 }, rotation: GEAR_HOLD_ROT }
        : transforms.get(bodyPoseKey(joint.part0, joint.part1)) ?? identityCFrame();
      const parent = this.parts.get(joint.part0);
      const child = this.parts.get(joint.part1);
      if (!parent || !child) continue;
      child.worldCFrame = cframeMultiply(
        cframeMultiply(cframeMultiply(parent.worldCFrame, joint.c0), joint.transform),
        cframeInverse(joint.c1)
      );
    }
    this.recomputeAccessories();
  }

  /**
   * Finds matching body attachment and solves exact scaled World CFrames for
   * every attached accessory, preventing meta.scale from distorting meta.position.
   */
  recomputeAccessories(): void {
    const bodyAttLookup = new Map<string, { part: VirtualBodyPart; attachment: VirtualAttachment }>();
    for (const part of this.parts.values()) {
      for (const [attName, att] of part.attachments) {
        if (!bodyAttLookup.has(attName)) {
          bodyAttLookup.set(attName, { part, attachment: att });
        }
      }
    }

    for (const acc of this.accessories) {
      let target: { part: VirtualBodyPart; attachment: VirtualAttachment } | undefined;

      if (acc.accessoryKind === "gear") {
        target = bodyAttLookup.get("RightGripAttachment");
      } else if (acc.attachmentName) {
        target = bodyAttLookup.get(acc.attachmentName);
      }
      if (!target) {
        target =
          bodyAttLookup.get("HatAttachment") ||
          bodyAttLookup.get("BodyBackAttachment") ||
          bodyAttLookup.values().next().value;
      }

      if (!target) continue;

      acc.attachedBodyPartName = target.part.name;
      acc.attachmentName = target.attachment.name;

      const autoScale =
        acc.accessoryKind === "gear"
          ? { x: 1, y: 1, z: 1 }
          : computeAccessoryHandleScale(
              target.part.name,
              this.humanoidDescription.scales,
              acc.scaleType,
              target.part.scaleType,
              this.rigType
            );
      acc.autoScale = autoScale;

      const adj = acc.adjustment;
      const metaScale: RbxVec3 = {
        x: Math.max(0.01, adj?.scale?.x ?? 1),
        y: Math.max(0.01, adj?.scale?.y ?? 1),
        z: Math.max(0.01, adj?.scale?.z ?? 1),
      };
      acc.worldScale = vec3Mul(autoScale, metaScale);
      acc.size = vec3Mul(acc.originalSize, acc.worldScale);

      const handleAttCF = acc.handleAttachment?.cframe ?? identityCFrame();
      const bodyAttachWorld = cframeMultiply(target.part.worldCFrame, target.attachment.cframe);

      const adjPos: RbxVec3 = {
        x: adj?.position?.x ?? 0,
        y: adj?.position?.y ?? 0,
        z: adj?.position?.z ?? 0,
      };
      const adjRotMat = cframeFromEulerYXZ(
        (adj?.rotation?.x ?? 0) * DEG_TO_RAD,
        (adj?.rotation?.y ?? 0) * DEG_TO_RAD,
        (adj?.rotation?.z ?? 0) * DEG_TO_RAD,
        adjPos
      );

      // Scale only the handle's pivot offset by acc.worldScale so meta.position stays in world studs
      const scaledHandleAtt = cframeScalePosition(handleAttCF, acc.worldScale);
      acc.worldCFrame = cframeMultiply(
        cframeMultiply(bodyAttachWorld, adjRotMat),
        cframeInverse(scaledHandleAtt)
      );
    }
  }

  /**
   * Shifts all stored worldCFrames vertically when scene geometry is grounded to Y = 0
   * so DataModel transforms remain 1:1 with the synchronized Three.js scene.
   */
  applyGroundOffsetY(offsetY: number): void {
    if (!Number.isFinite(offsetY) || Math.abs(offsetY) < 1e-6) return;
    this.rootBaseCFrame = {
      position: {
        ...this.rootBaseCFrame.position,
        y: this.rootBaseCFrame.position.y + offsetY,
      },
      rotation: this.rootBaseCFrame.rotation,
    };
    for (const part of this.parts.values()) {
      part.worldCFrame = {
        position: {
          x: part.worldCFrame.position.x,
          y: part.worldCFrame.position.y + offsetY,
          z: part.worldCFrame.position.z,
        },
        rotation: part.worldCFrame.rotation,
      };
    }
    for (const acc of this.accessories) {
      acc.worldCFrame = {
        position: {
          x: acc.worldCFrame.position.x,
          y: acc.worldCFrame.position.y + offsetY,
          z: acc.worldCFrame.position.z,
        },
        rotation: acc.worldCFrame.rotation,
      };
    }
  }
}
