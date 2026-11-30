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

export interface WornItem {
  id: number;
  name: string;
  assetType: string;
  creatorName: string | null;
  price: number | null;
  isOffSale: boolean | null;
  thumbnailUrl: string | null;
  catalogUrl: string;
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
  checked?: boolean;
  tags?: string[];
  note?: string;
}

export type BookmarkSort = "newest" | "oldest" | "az" | "unchecked";
export type BookmarkStatusFilter = "all" | "unchecked" | "checked";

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
