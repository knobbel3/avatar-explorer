"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shirt, Sparkles } from "lucide-react";
import { OutfitsLibraryTab } from "./library/OutfitsLibraryTab";
import { WardrobeLibraryTab } from "./library/WardrobeLibraryTab";
import { useStudio } from "./StudioProvider";

export type LibraryTabKey = "outfits" | "accessories";

function normalizeTab(raw: string | null): LibraryTabKey {
  if (raw === "accessories" || raw === "wardrobe") return "accessories";
  return "outfits";
}

export function LibraryWorkspace() {
  const searchParams = useSearchParams();
  const { prefs, outfitsMap, wardrobeMap } = useStudio();

  const [activeTab, setActiveTab] = useState<LibraryTabKey>(() =>
    normalizeTab(searchParams.get("tab"))
  );
  const [filterAsset, setFilterAsset] = useState<{ id: number; name: string } | null>(null);

  const inspectOutfitParam = searchParams.get("inspectOutfit");
  const tagItemParam = searchParams.get("tagItem");

  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (paramTab) {
      setActiveTab(normalizeTab(paramTab));
    }
  }, [searchParams]);

  const switchTab = (nextTab: LibraryTabKey) => {
    setActiveTab(nextTab);
    if (nextTab !== "outfits") {
      setFilterAsset(null);
    }
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      url.searchParams.delete("inspectOutfit");
      url.searchParams.delete("tagItem");
      window.history.replaceState({}, "", url.toString());
    }
  };

  return (
    <main className="lib-main">
      <div className="lib-header">
        <div className="lib-collection-tabs" role="tablist" aria-label="Library collections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "outfits"}
            className={`lib-collection-tab ${activeTab === "outfits" ? "active" : ""}`}
            onClick={() => switchTab("outfits")}
          >
            <Sparkles size={14} />
            <span>Outfits</span>
            <span className="count-pill">{outfitsMap.size}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "accessories"}
            className={`lib-collection-tab ${activeTab === "accessories" ? "active" : ""}`}
            onClick={() => switchTab("accessories")}
          >
            <Shirt size={14} />
            <span>Accessories</span>
            <span className="count-pill">{wardrobeMap.size}</span>
          </button>
        </div>
      </div>

      <div>
        {activeTab === "outfits" && (
          <OutfitsLibraryTab
            cardSize={prefs.cardSize}
            initialInspectId={inspectOutfitParam}
            filterAsset={filterAsset}
            onClearFilterAsset={() => setFilterAsset(null)}
          />
        )}

        {activeTab === "accessories" && (
          <WardrobeLibraryTab
            cardSize={prefs.cardSize}
            initialTagItemKey={tagItemParam}
            onViewOutfitsUsingAsset={(assetId, name) => {
              setFilterAsset({ id: assetId, name });
              switchTab("outfits");
            }}
          />
        )}
      </div>
    </main>
  );
}
