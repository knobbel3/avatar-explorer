import { Suspense } from "react";
import { AvatarExplorer } from "@/components/AvatarExplorer";

export default function ExplorerPage() {
  return (
    <Suspense fallback={<div className="shell-body" />}>
      <AvatarExplorer />
    </Suspense>
  );
}
