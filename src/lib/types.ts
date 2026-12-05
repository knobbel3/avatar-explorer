export type AvatarSize = "100x100" | "150x150" | "352x352" | "420x420" | "720x720";
export type ThumbnailType = "Avatar" | "AvatarHeadShot";
export type FriendsMode = "paged" | "all";
export type ThemeMode = "dark" | "light";
export type PlinthTone = "studio" | "light" | "dark";

export interface AvatarUser {
  id: number;
  username: string;
  displayName: string;
  hasVerifiedBadge: boolean;
  isDeleted?: boolean;
  avatarUrl: string | null;
  avatarState?: string;
  friendsCount?: number | null;
  description?: string;
  created?: string | null;
}

export interface SearchUsersResponse {
  users: AvatarUser[];
}

export interface FriendsPageResponse {
  userId: number;
  mode: FriendsMode;
  totalReturned: number;
  prevCursor: string | null;
  nextCursor: string | null;
  friends: AvatarUser[];
  fromCache?: boolean;
}

export interface CachedBundleInfo {
  id: number;
  name: string;
  price: number | null;
  isOffSale: boolean | null;
}

export interface CatalogBundleAssetItem {
  id: number;
  name: string;
  assetType: string;
  assetTypeId?: number;
  thumbnailUrl?: string | null;
}

export interface WornItem {
  id: number;
  name: string;
  assetType: string;
  creatorName: string | null;
  price: number | null;
  isOffSale: boolean | null;
  thumbnailUrl: string | null;
  catalogUrl: string;
  bundle?: CachedBundleInfo | null;
}

export interface OutfitSummary {
  id: number;
  name: string;
  isEditable: boolean;
  outfitType: string | null;
}

export interface AvatarDetailsResponse {
  user: AvatarUser;
  playerAvatarType: string | null;
  wornItems: WornItem[];
  outfits: OutfitSummary[];
}

export interface SavedAvatar {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  savedAt: number;
  tags?: string[];
  note?: string;
}

export type BookmarkSort = "newest" | "oldest" | "az";

export interface HealthResponse {
  ok: boolean;
  hasEnvCookie: boolean;
}

export type AuthSessionStatus = "authenticated" | "invalid" | "none";
export type AuthSessionSource = "cookie" | "env" | null;

export interface AuthenticatedRobloxUser {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AuthSessionResponse {
  status: AuthSessionStatus;
  source: AuthSessionSource;
  user: AuthenticatedRobloxUser | null;
  hasEnvCookie: boolean;
  error?: string;
}

export type BranchStatus = "idle" | "prefetching" | "ready" | "loading" | "error";

export interface WorkspaceBranch {
  user: AvatarUser;
  viaUsername?: string;
  addedAt: number;
  friends: AvatarUser[];
  nextCursor: string | null;
  exhausted: boolean;
  status: BranchStatus;
  scrollY: number;
  seenSnapshotIds?: number[];
}

export interface UserPreferences {
  theme: ThemeMode;
  plinth: PlinthTone;
  thumbSize: AvatarSize;
  cardSize: number;
  alwaysShowNames: boolean;
  hideSeen: boolean;
  hideBroken: boolean;
  sidebarOpen: boolean;
  cookieSessionOnly: boolean;
}

export interface ToastItem {
  id: string;
  message: string;
  tone?: "default" | "success" | "error";
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Avatar3DManifestResponse {
  userId: number;
  camera: {
    position: Vec3;
    direction: Vec3;
    fov: number;
  };
  aabb: {
    min: Vec3;
    max: Vec3;
  };
  objUrl: string;
  mtlText: string | null;
  doubleSidedMaterials: string[];
}

// ---------------------------------------------------------------------------
// Multi-Workspace Studio, Outfits & Wardrobe Schemas
// ---------------------------------------------------------------------------

export interface CompactBranchRecord {
  user: AvatarUser;
  viaUsername?: string;
  addedAt: number;
}

export interface CompactWorkspaceState {
  activeUserId: number | null;
  branches: CompactBranchRecord[];
}

export interface OutfitItemAdjustment {
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  order?: number;
  puffiness?: number;
  version?: number;
}

export interface OutfitEmoteEntry {
  assetId: number;
  assetName?: string;
  position: number;
  cached?: OutfitAssetEntry["cached"];
}

export interface OutfitAssetEntry {
  assetId: number;
  assetType: string;
  assetTypeId?: number;
  meta?: OutfitItemAdjustment;
  cached?: {
    name: string;
    creatorName: string | null;
    price: number | null;
    isOffSale: boolean | null;
    thumbnailUrl: string | null;
    priceCheckedAt: number;
    bundle?: CachedBundleInfo | null;
  };
}

export interface OutfitBodyColors {
  head: string;
  torso: string;
  leftArm: string;
  rightArm: string;
  leftLeg: string;
  rightLeg: string;
}

export interface OutfitScales {
  height: number;
  width: number;
  head: number;
  depth: number;
  proportion: number;
  bodyType: number;
}

export interface OutfitRecipe {
  rigType: "R6" | "R15";
  bodyColors: OutfitBodyColors;
  scales: OutfitScales;
  items: OutfitAssetEntry[];
  emotes?: OutfitEmoteEntry[];
  defaultShirtApplied?: boolean;
  defaultPantsApplied?: boolean;
}

export interface OutfitRevision {
  savedAt: number;
  recipe: OutfitRecipe;
  thumbnailDataUrl?: string | null;
}

export interface CustomOutfit {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  favorite: boolean;
  tags: string[];
  note: string;
  thumbnailDataUrl: string | null;
  thumbnailMode: "roblox-render" | "front-auto" | "custom-angle" | "roblox-2d";
  recipe: OutfitRecipe;
  revisions: OutfitRevision[];
}

export interface OutfitRender2DResponse {
  mode: "2d";
  dataUrl: string;
  size: "420x420" | "720x720";
}

export interface OutfitRender3DResponse {
  mode: "3d";
  manifest: Avatar3DManifestResponse;
}

export type OutfitRenderResponse = OutfitRender2DResponse | OutfitRender3DResponse;

export interface OutfitDraft {
  name: string;
  linkedOutfitId: string | null;
  dirty: boolean;
  updatedAt: number;
  recipe: OutfitRecipe;
}

export interface OutfitDraftSnapshot {
  name: string;
  linkedOutfitId: string | null;
  recipe: OutfitRecipe;
}

export interface OutfitDraftHistory {
  past: OutfitDraftSnapshot[];
  future: OutfitDraftSnapshot[];
}

export type WardrobeSlotGroup =
  | "hair"
  | "hat"
  | "face"
  | "back"
  | "accessories"
  | "classic-clothing"
  | "layered-clothing"
  | "bundles";

export interface SavedWardrobeItem {
  key: string; // "Asset:<id>" | "Bundle:<id>"
  id: number;
  itemType: "Asset" | "Bundle";
  name: string;
  assetType: string;
  slotGroup: WardrobeSlotGroup;
  creatorName: string | null;
  price: number | null;
  isOffSale: boolean | null;
  thumbnailUrl: string | null;
  catalogUrl: string;
  savedAt: number;
  priceCheckedAt: number;
  favorite: boolean;
  tags: string[];
  note: string;
}

export interface StudioBackupPayload {
  schema: "roblox-avatar-studio-backup";
  version: 1;
  exportedAt: number;
  prefs: UserPreferences;
  pinnedTags: string[];
  pinnedOutfitTags: string[];
  pinnedWardrobeTags: string[];
  bookmarks: SavedAvatar[];
  outfits: CustomOutfit[];
  wardrobeItems: SavedWardrobeItem[];
}

export interface AvatarSpecResponse {
  user: AvatarUser;
  thumbnailUrl: string | null;
  recipe: OutfitRecipe;
  outfits: OutfitSummary[];
}

export interface RobloxOutfitSpecResponse {
  id: number;
  name: string;
  thumbnailUrl: string | null;
  recipe: OutfitRecipe;
}

export interface CatalogItemSummaryResponse {
  key: string;
  id: number;
  itemType: "Asset" | "Bundle";
  bundleTypeId?: number;
  name: string;
  assetType: string;
  assetTypeId?: number;
  description?: string | null;
  creatorName: string | null;
  creatorType?: "User" | "Group" | null;
  creatorTargetId?: number | null;
  creatorHasVerifiedBadge?: boolean;
  price: number | null;
  isOffSale: boolean | null;
  isLimited?: boolean;
  lowestResalePrice?: number | null;
  favoriteCount?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  thumbnailUrl: string | null;
  catalogUrl: string;
  bundle?: CachedBundleInfo | null;
  bundleItems?: CatalogBundleAssetItem[];
  bundleOutfitId?: number | null;
}

export interface CatalogSearchItem {
  key: string; // "Asset:<id>" | "Bundle:<id>"
  id: number;
  itemType: "Asset" | "Bundle";
  bundleTypeId?: number;
  name: string;
  assetType: string;
  assetTypeId?: number;
  description?: string | null;
  creatorName: string | null;
  creatorType?: "User" | "Group" | null;
  creatorTargetId?: number | null;
  creatorHasVerifiedBadge?: boolean;
  price: number | null;
  isOffSale: boolean | null;
  isLimited?: boolean;
  lowestResalePrice?: number | null;
  favoriteCount?: number | null;
  thumbnailUrl: string | null;
  catalogUrl: string;
  bundledItems?: CatalogBundleAssetItem[];
}

export interface CatalogSearchResponse {
  items: CatalogSearchItem[];
  nextCursor: string | null;
}

export interface CatalogTaxonomySubcategory {
  id: string;
  label: string;
  taxonomy?: string | null;
  assetTypeIds?: number[];
  bundleTypeIds?: number[];
  subcategoryId?: number | null;
}

export interface CatalogTaxonomyCategory {
  id: string;
  label: string;
  taxonomy: string;
  categoryId?: number | null;
  assetTypeIds: number[];
  bundleTypeIds: number[];
  subcategories: CatalogTaxonomySubcategory[];
}

export interface CatalogTaxonomyResponse {
  categories: CatalogTaxonomyCategory[];
}

export interface CatalogRecommendationResponse {
  items: CatalogSearchItem[];
}
