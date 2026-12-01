import type { Metadata } from "next";
import { StudioProvider } from "@/components/StudioProvider";
import { StudioShell } from "@/components/StudioShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Avatar Studio · Roblox Discovery & Outfit Workspace",
  description: "Obsidian Studio multi-workspace Roblox avatar discovery, outfit remix, and 3D model tools",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>
        <StudioProvider>
          <StudioShell>{children}</StudioShell>
        </StudioProvider>
      </body>
    </html>
  );
}
