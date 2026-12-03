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
    id: "creator",
    href: "/creator",
    title: "Avatar Creator",
    shortTitle: "Creator",
    subtitle: "Browse the catalog, style 3D avatars, and organize saved outfits & accessories.",
    icon: "sparkles",
    accent: "#ec4899",
    status: "ready",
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
