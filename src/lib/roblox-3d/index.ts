export { attachRobloxLighting, rawHexColor } from "./lighting";
export type { RobloxLightingRig } from "./lighting";
export { parseRobloxMtl, RobloxMaterialLibrary } from "./mtl-loader";
export type { RobloxMaterialLibraryOptions } from "./mtl-loader";
export { cleanRobloxObjText, parseRobloxObj } from "./obj-loader";
export type { ParsedRobloxModel } from "./obj-loader";
export {
  hasRobloxEmission,
  patchRobloxStandardMaterial,
  RobloxEmissionComposer,
} from "./shaders";
export type { RobloxAlphaMode, RobloxMaterialUserData } from "./shaders";
export { resolveProxyCdnUrl, resolveRobloxCdnUrl } from "./url";
export { createRoblox3DViewport } from "./viewport";
export type {
  AssetUrlResolver,
  Roblox3DAabb,
  Roblox3DCameraSpec,
  Roblox3DLightingMode,
  Roblox3DSceneSource,
  Roblox3DViewportController,
  Roblox3DViewportOptions,
  Vec3,
} from "./types";
export {
  buildCompositeAvatarTextures,
  composeOutfitAvatar,
  composeSingleAsset,
  createClassicHeadGeometry,
  createMappedBoxGeometry,
  isRbxmBinary,
  isRbxmxXml,
  loadAssetImage,
  parseRbxm,
  parseRbxmx,
  parseRobloxMesh,
  parseRobloxModel,
  type ComposedAvatarResult,
  type CompositeAvatarTextures,
  type ParsedRobloxMesh,
  type RbxCFrame,
  type RbxColor3,
  type RbxInstance,
  type RbxPropertyValue,
  type RbxVec3,
} from "./composer";
