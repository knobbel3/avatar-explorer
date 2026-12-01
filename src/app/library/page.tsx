import { Suspense } from "react";
import { LibraryWorkspace } from "@/components/LibraryWorkspace";

export default function LibraryPage() {
  return (
    <Suspense fallback={<div className="shell-body" />}>
      <LibraryWorkspace />
    </Suspense>
  );
}
