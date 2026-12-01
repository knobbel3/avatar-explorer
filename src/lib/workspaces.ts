export type WorkspaceStatus = "ready" | "soon";

export type WorkspaceIconKey = "compass" | "bookmark" | "sparkles" | "package";

export interface WorkspaceDefinition {
  id: string;
  href: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  icon: WorkspaceIconKey;
  accent: string;
  status: WorkspaceStatus;
}

export const WORKSPACES: readonly WorkspaceDefinition[] = [
  {
    id: "explorer",
    href: "/explorer",
    title: "Avatar Explorer",
    shortTitle: "Explorer",
    subtitle: "Browse friend graphs, inspect 3D avatars, and bookmark players.",
    icon: "compass",
    accent: "#6366f1",
    status: "ready",
  },
  {
    id: "library",
    href: "/library",
    title: "Library & Wardrobe",
    shortTitle: "Library",
    subtitle: "Saved players, custom outfits, and bookmarked accessories.",
    icon: "bookmark",
    accent: "#f59e0b",
    status: "soon",
  },
  {
    id: "outfits",
    href: "/outfits",
    title: "Outfit Creator",
    shortTitle: "Outfits",
    subtitle: "Mix accessories, search the catalog, and customize rigs in 3D.",
    icon: "sparkles",
    accent: "#ec4899",
    status: "soon",
  },
  {
    id: "export",
    href: "/export",
    title: "Model Exporter",
    shortTitle: "Exporter",
    subtitle: "Export avatars and accessories to GLB, OBJ, or Roblox Studio.",
    icon: "package",
    accent: "#14b8a6",
    status: "soon",
  },
] as const;

export function getReadyWorkspaces(): WorkspaceDefinition[] {
  return WORKSPACES.filter((w) => w.status === "ready");
}
