import { Suspense } from "react";
import { OutfitCreatorWorkspace } from "@/components/OutfitCreatorWorkspace";

export default function OutfitsPage() {
  return (
    <Suspense fallback={<div className="shell-body" />}>
      <OutfitCreatorWorkspace />
    </Suspense>
  );
}
