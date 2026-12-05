export {
  composeOutfitAvatar,
  composeSingleAsset,
  loadBodyAnimation,
  type LoadBodyAnimationOptions,
} from "./rig-builder";
export type {
  BodyAnimation,
  BodyAnimationFailureReason,
  BodyAnimationLoadResult,
  BodyMotion,
} from "./body-animation";
export {
  buildCompositeAvatarTextures,
  createBeveledR6PartGeometry,
  createClassicHeadGeometry,
  createMappedBoxGeometry,
  loadAssetImage,
  type CompositeAvatarTextures,
} from "./clothing-compositor";
export {
  CANONICAL_R15_PARTS,
  CANONICAL_R6_PARTS,
  DEFAULT_CLASSIC_FACE_ID,
  DEFAULT_R15_V2_CAGE_IDS,
  DEFAULT_R15_V2_MESH_IDS,
  R15_JOINTS,
  R6_JOINTS,
  type CanonicalAttachmentSpec,
  type CanonicalR15PartSpec,
  type CanonicalR6PartSpec,
  type FallbackBoxLayout,
} from "./canonical-rigs";
export {
  collectPartAttachments,
  slotBodyColor,
  VirtualCharacterModel,
  type VirtualAccessory,
  type VirtualAttachment,
  type VirtualBodyPart,
  type VirtualCharacterMesh,
  type VirtualHumanoidDescription,
  type VirtualMotor6D,
  type VirtualSpecialMesh,
  type VirtualSurfaceAppearance,
  type VirtualWrapLayer,
} from "./character-datamodel";
export {
  computeAccessoryHandleScale,
  computeBodyPartScale,
  computeUserScaleForPart,
  getAvatarPartScaleTypeFromInstance,
  getPartTypeAndProportionScale,
  MAP_CLASSIC_NORMAL,
  MAP_CLASSIC_SLENDER,
  MAP_PROPORTION_NORMAL,
  MAP_PROPORTION_SLENDER,
  parseAvatarPartScaleType,
} from "./proportion-tables";
export { createSurfaceMaterial, scaleGeometryToTarget, syncCharacterToThree } from "./three-sync";
export { parseRobloxModel } from "./model-parser";
export { isRbxmBinary, parseRbxm } from "./rbxm-parser";
export { isRbxmxXml, parseRbxmx } from "./rbxmx-parser";
export { parseRobloxMesh, type ParsedRobloxMesh } from "./roblox-mesh-parser";
export type {
  AnimatableComposedAvatarResult,
  AvatarAnimationLoadResult,
  AvatarPartScaleType,
  BodyAnimationPlayer,
  ComposedAvatarResult,
  CompositeSlot,
  RbxCFrame,
  RbxColor3,
  RbxInstance,
  RbxPropertyValue,
  RbxVec3,
} from "./types";
